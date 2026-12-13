import { parseWikiLinkRaw } from '@shared/wikiLinks'

export interface WikiLink {
  title: string
  alias: string | null
  noteTitle?: string
  heading?: string | null
}

function stripBlockquotePrefix(line: string): string {
  let rest = line
  while (/^\s{0,3}>/.test(rest)) {
    rest = rest.replace(/^\s{0,3}> ?/, '')
  }
  return rest
}

function leadingSpaces(line: string): number {
  let count = 0
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === ' ') count += 1
    else if (ch === '\t') count += 4
    else break
  }
  return count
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
          const parsed = parseWikiLinkRaw(raw)
          const title = parsed.rawTarget
          const alias = parsed.alias
          const key = title.toLocaleLowerCase()
          if (title && !links.has(key)) {
            links.set(key, {
              title,
              alias,
              ...(parsed.heading ? { noteTitle: parsed.noteTitle, heading: parsed.heading } : {})
            })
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
 * fenced code blocks (including inside blockquotes & nested lists), indented code blocks,
 * nested list items & continuations, inline code spans, and backslash escapes.
 */
export function extractWikiLinks(markdown: string): WikiLink[] {
  if (!markdown || !markdown.includes('[[')) return []

  const links = new Map<string, WikiLink>()
  const lines = markdown.split(/\r?\n/)
  let fenceChar: string | null = null
  let fenceLen = 0
  let inParagraph = false
  // Minimum content indentation of the active list item (null when not inside a list)
  let listContentIndent: number | null = null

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

    const indent = leadingSpaces(stripped)
    const listMarker = /^([ \t]*)([-*+]|\d+[.)])\s+/.exec(stripped)
    const isListItem =
      listMarker !== null &&
      (listContentIndent !== null ? indent <= listContentIndent + 3 : indent < 4)

    if (isListItem && listMarker) {
      listContentIndent = indent + listMarker[2].length + 1
      inParagraph = false
      if (stripped.includes('[[')) {
        scanLineForWikiLinks(stripped, links)
      }
      continue
    }

    // Drop list context if a non-blank line returns to column 0 without list indentation
    if (listContentIndent !== null && indent < listContentIndent && !inParagraph) {
      listContentIndent = null
    }

    const containerIndent = listContentIndent ?? 0
    const relativeIndent = indent - containerIndent

    // Top-level or list-nested indented code block (>= 4 spaces beyond container indent when not continuing a paragraph)
    // Checked BEFORE fenceOpen so `    ``` ` inside an indented code block never opens a bogus fence!
    if (!inParagraph && relativeIndent >= 4) {
      continue
    }

    // Fenced code block opening (at most 3 spaces beyond container indent per CommonMark)
    if (relativeIndent <= 3) {
      const trimmed = stripped.trimStart()
      const fenceOpen = /^(`{3,}|~{3,})(.*)$/.exec(trimmed)
      if (fenceOpen) {
        const ch = fenceOpen[1][0]
        if (ch === '~' || !fenceOpen[2].includes('`')) {
          fenceChar = ch
          fenceLen = fenceOpen[1].length
          inParagraph = false
          continue
        }
      }
    }

    if (stripped.includes('[[')) {
      scanLineForWikiLinks(stripped, links)
    }

    inParagraph = !/^\s*(?:#{1,6}\s|={3,}\s*$|-{3,}\s*$)/.test(stripped)
  }

  return [...links.values()]
}
