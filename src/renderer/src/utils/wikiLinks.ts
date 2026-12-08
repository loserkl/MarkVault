export interface WikiLink {
  title: string
  alias: string | null
}

function stripBlockquotePrefix(line: string): string {
  // Strip repeated CommonMark blockquote prefixes (`> ` or `>`) with up to 3 leading spaces.
  let rest = line
  while (/^\s{0,3}>/.test(rest)) {
    rest = rest.replace(/^\s{0,3}> ?/, '')
  }
  return rest
}

function scanLineForWikiLinks(line: string, links: Map<string, WikiLink>): void {
  let i = 0
  const len = line.length
  while (i < len) {
    const ch = line[i]
    // Backslash escape: skip escaped character (e.g. `\[[escaped]]`)
    if (ch === '\\' && i + 1 < len) {
      i += 2
      continue
    }
    // Inline code span (`...`, ``...``, etc.)
    if (ch === '`') {
      let tickEnd = i
      while (tickEnd < len && line[tickEnd] === '`') tickEnd++
      const tickLen = tickEnd - i
      let pos = tickEnd
      let closed = false
      while (pos < len) {
        const nextTick = line.indexOf('`', pos)
        if (nextTick === -1) break
        let runEnd = nextTick
        while (runEnd < len && line[runEnd] === '`') runEnd++
        if (runEnd - nextTick === tickLen) {
          i = runEnd
          closed = true
          break
        }
        pos = runEnd
      }
      if (!closed) i = tickEnd
      continue
    }
    // WikiLink: [[target]] or [[target|alias]]
    if (ch === '[' && line[i + 1] === '[') {
      const end = line.indexOf(']]', i + 2)
      if (end > i + 2) {
        const raw = line.slice(i + 2, end)
        if (!/[\[\]\r\n]/.test(raw)) {
          const pipeIdx = raw.indexOf('|')
          const title = (pipeIdx >= 0 ? raw.slice(0, pipeIdx) : raw).trim()
          const alias = pipeIdx >= 0 ? raw.slice(pipeIdx + 1).trim() || null : null
          const key = title.toLocaleLowerCase()
          if (title && !links.has(key)) {
            links.set(key, { title, alias })
          }
          i = end + 2
          continue
        }
      }
    }
    i++
  }
}

/**
 * Zero-dependency O(N) CommonMark-aware WikiLink extractor.
 * Avoids pulling `markdown-it` (290 KB+) into the main app shell while respecting
 * fenced code blocks (including inside blockquotes & lists), indented code blocks,
 * inline code spans, and backslash escapes.
 */
export function extractWikiLinks(markdown: string): WikiLink[] {
  if (!markdown || !markdown.includes('[[')) return []

  const links = new Map<string, WikiLink>()
  const lines = markdown.split(/\r?\n/)
  let fenceChar: string | null = null
  let fenceLen = 0
  let inParagraph = false

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i]
    const stripped = stripBlockquotePrefix(rawLine)

    if (fenceChar) {
      const trimmed = stripped.trimStart()
      if (
        trimmed.startsWith(fenceChar.repeat(fenceLen)) &&
        new RegExp(`^\\${fenceChar}{${fenceLen},}\\s*$`).test(trimmed)
      ) {
        fenceChar = null
        fenceLen = 0
      }
      inParagraph = false
      continue
    }

    if (stripped.trim().length === 0) {
      inParagraph = false
      continue
    }

    // Fenced code block opening (top-level, inside blockquote, or indented inside list items)
    const fenceOpen = /^\s*(`{3,}|~{3,})(.*)$/.exec(stripped)
    if (fenceOpen) {
      const ch = fenceOpen[1][0]
      // CommonMark: backtick fence info string cannot contain backticks
      if (ch === '~' || !fenceOpen[2].includes('`')) {
        fenceChar = ch
        fenceLen = fenceOpen[1].length
        inParagraph = false
        continue
      }
    }

    // Indented code block (4+ leading spaces or leading tab when not continuing a paragraph)
    if (!inParagraph && (/^(?: {4}|\t)/.test(stripped))) {
      continue
    }

    if (stripped.includes('[[')) {
      scanLineForWikiLinks(stripped, links)
    }

    // Track whether the next line could be a lazy paragraph continuation
    inParagraph = !/^\s*(?:#{1,6}\s|[-*+]\s|\d+[.)]\s|={3,}\s*$|-{3,}\s*$)/.test(stripped)
  }

  return [...links.values()]
}
