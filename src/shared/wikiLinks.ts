/**
 * Safe Markdown WikiLink parsing, section heading indexing, and renaming utilities.
 * Supports `[[Note]]`, `[[Note|Alias]]`, `[[Note#Section]]`, and `[[Note#Section|Alias]]`
 * while preserving legacy note titles that legitimately contain `#`.
 */

export interface WikiLinkRewriteResult {
  content: string
  replacements: number
}

export interface ParsedWikiTarget {
  rawTarget: string
  noteTitle: string
  heading: string | null
  alias: string | null
}

export interface IndexedHeading {
  level: number
  text: string
  slug: string
  path: string
  line: number
}

export function parseWikiLinkRaw(raw: string): ParsedWikiTarget {
  const pipeIdx = raw.indexOf('|')
  const rawTarget = (pipeIdx >= 0 ? raw.slice(0, pipeIdx) : raw).trim()
  const alias = pipeIdx >= 0 ? raw.slice(pipeIdx + 1).trim() || null : null
  const hashIdx = rawTarget.indexOf('#')
  if (hashIdx > 0) {
    const noteTitle = rawTarget.slice(0, hashIdx).trim()
    const heading = rawTarget.slice(hashIdx + 1).trim() || null
    if (noteTitle) {
      return { rawTarget, noteTitle, heading, alias }
    }
  }
  return { rawTarget, noteTitle: rawTarget, heading: null, alias }
}

export function formatWikiLinkDisplay(raw: string): string {
  const parsed = parseWikiLinkRaw(raw)
  if (parsed.alias) return parsed.alias
  if (parsed.heading && parsed.noteTitle) {
    return `${parsed.noteTitle} › ${parsed.heading}`
  }
  return parsed.rawTarget
}

/**
 * Deterministic heading slug shared across Main process previews, TOC generator,
 * Markdown preview anchors, and Rich/Split heading navigation.
 */
export function slugifyHeadingText(raw: string): string {
  const normalized = raw
    .normalize('NFC')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]+/gu, '')
    .replace(/[\s-]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return normalized || 'section'
}

export function createHeadingSlugGenerator(): { next: (text: string) => string } {
  const used = new Set<string>()
  const counts = new Map<string, number>()

  return {
    next(text: string): string {
      const base = slugifyHeadingText(text)
      if (!used.has(base)) {
        used.add(base)
        counts.set(base, 1)
        return base
      }
      let n = (counts.get(base) || 1) + 1
      while (used.has(`${base}-${n}`)) {
        n++
      }
      counts.set(base, n)
      const slug = `${base}-${n}`
      used.add(slug)
      return slug
    }
  }
}

interface FenceState {
  marker: '`' | '~'
  length: number
}

function stepFence(line: string, current: FenceState | null): { fence: FenceState | null; isFenceLine: boolean } {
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
 * Extract Markdown headings with deterministic slugs and parent breadcrumb paths
 * (skipping fenced code blocks, display math blocks, and auto-generated TOC blocks).
 */
export function extractHeadingIndex(markdown: string): IndexedHeading[] {
  if (!markdown) return []
  const lines = markdown.split(/\r\n?|\n/)
  const slugGen = createHeadingSlugGenerator()
  const stack: Array<{ level: number; text: string }> = []
  const headings: IndexedHeading[] = []
  let inFence: FenceState | null = null
  let inMath = false
  let inAutoToc = false

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const trimmed = line.trim()
    const fenceUpdate = stepFence(line, inFence)
    inFence = fenceUpdate.fence
    if (fenceUpdate.isFenceLine || inFence) continue

    if (trimmed.startsWith('$$')) {
      if (!(trimmed.length > 4 && trimmed.endsWith('$$'))) {
        inMath = !inMath
      }
      continue
    }
    if (inMath) continue

    if (trimmed === '<!-- mv-toc:start -->') {
      inAutoToc = true
      continue
    }
    if (inAutoToc) {
      if (trimmed === '<!-- mv-toc:end -->') inAutoToc = false
      continue
    }

    const m = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line)
    if (!m) continue
    const level = m[1].length
    const text = m[2]
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_all, target: string, alias?: string) => alias || target)
      .replace(/[*_`~==]+/g, '')
      .replace(/\s+/g, ' ')
      .trim()
    if (!text) continue

    while (stack.length > 0 && stack[stack.length - 1].level >= level) {
      stack.pop()
    }
    stack.push({ level, text })
    headings.push({
      level,
      text,
      slug: slugGen.next(text),
      path: stack.map((item) => item.text).join(' / '),
      line: i
    })
  }
  return headings
}

/**
 * Find the heading matching a `#anchor` or `#Heading Text` target.
 * Matches exact slug first (preserving `-2`/`-3` duplicate disambiguation),
 * then normalized slug, then case-insensitive exact heading text.
 */
export function findMatchingHeadingIndex<T extends { text: string; slug?: string }>(
  headings: readonly T[],
  rawQuery: string
): number {
  const clean = rawQuery.trim()
  if (!clean || headings.length === 0) return -1
  const lower = clean.normalize('NFC').toLowerCase()
  const exactSlugIdx = headings.findIndex(
    (h) => (h.slug || slugifyHeadingText(h.text)).normalize('NFC').toLowerCase() === lower
  )
  if (exactSlugIdx >= 0) return exactSlugIdx

  const normalizedSlug = slugifyHeadingText(clean)
  const slugIdx = headings.findIndex(
    (h) => (h.slug || slugifyHeadingText(h.text)) === normalizedSlug
  )
  if (slugIdx >= 0) return slugIdx

  return headings.findIndex((h) => h.text.normalize('NFC').trim().toLowerCase() === lower)
}

export function extractSectionSnippet(
  markdown: string,
  headingQuery: string,
  maxChars = 220
): { heading: IndexedHeading | null; snippet: string } {
  const headings = extractHeadingIndex(markdown)
  const idx = findMatchingHeadingIndex(headings, headingQuery)
  if (idx < 0) return { heading: null, snippet: '' }

  const target = headings[idx]
  const lines = markdown.split(/\r\n?|\n/)
  let endLine = lines.length
  for (let i = idx + 1; i < headings.length; i++) {
    if (headings[i].level <= target.level) {
      endLine = headings[i].line
      break
    }
  }

  const parts: string[] = []
  let inFence: FenceState | null = null
  for (let i = target.line + 1; i < endLine; i++) {
    const rawLine = lines[i]
    const fenceUpdate = stepFence(rawLine, inFence)
    inFence = fenceUpdate.fence
    if (fenceUpdate.isFenceLine) continue
    const cleaned = rawLine
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, (_m, alt: string) => (alt ? `[图片: ${alt}]` : '[图片]'))
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, t: string, a?: string) => a || formatWikiLinkDisplay(t))
      .replace(/^\s{0,3}(?:#{1,6}\s+|>\s*|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+\.\s+)/, '')
      .replace(/[*_`~==]+/g, '')
      .replace(/\s+/g, ' ')
      .trim()
    if (!cleaned) continue
    parts.push(cleaned)
    if (parts.join(' ').length >= maxChars) break
  }

  const joined = parts.join(' ').trim()
  const snippet = joined.length > maxChars ? `${joined.slice(0, maxChars).trimEnd()}…` : joined
  return { heading: target, snippet }
}

/**
 * Check whether a Markdown document references `targetTitle` via `[[targetTitle]]`,
 * `[[targetTitle|alias]]`, or `[[targetTitle#section]]` outside fenced code & inline code.
 */
export function markdownReferencesWikiTitle(markdown: string, targetTitle: string): boolean {
  const cleanTarget = targetTitle.trim().toLowerCase()
  if (!markdown || !cleanTarget || !markdown.includes('[[')) return false
  const lines = markdown.split(/\r\n?|\n/)
  let inFence: FenceState | null = null
  for (const line of lines) {
    const fenceUpdate = stepFence(line, inFence)
    inFence = fenceUpdate.fence
    if (fenceUpdate.isFenceLine || inFence || !line.includes('[[')) continue
    let i = 0
    while (i < line.length) {
      if (line[i] === '\\' && i + 1 < line.length) {
        i += 2
        continue
      }
      if (line[i] === '`') {
        let end = i
        while (end < line.length && line[end] === '`') end++
        const ticks = line.slice(i, end)
        const close = line.indexOf(ticks, end)
        i = close !== -1 ? close + ticks.length : end
        continue
      }
      if (line[i] === '[' && line[i + 1] === '[') {
        const close = line.indexOf(']]', i + 2)
        if (close > i + 2) {
          const inner = line.slice(i + 2, close)
          if (!inner.includes('[') && !inner.includes('\n')) {
            const parsed = parseWikiLinkRaw(inner)
            if (
              parsed.rawTarget.toLowerCase() === cleanTarget ||
              parsed.noteTitle.toLowerCase() === cleanTarget
            ) {
              return true
            }
          }
          i = close + 2
          continue
        }
      }
      i++
    }
  }
  return false
}

function rewriteLineOutsideInlineCode(
  line: string,
  oldLower: string,
  newTitle: string
): { line: string; replacements: number } {
  let out = ''
  let i = 0
  let replacements = 0

  while (i < line.length) {
    // Skip inline code spans (`...`, ``...``, etc.)
    if (line[i] === '`') {
      let tickEnd = i
      while (tickEnd < line.length && line[tickEnd] === '`') tickEnd++
      const ticks = line.slice(i, tickEnd)
      const closeIdx = line.indexOf(ticks, tickEnd)
      if (closeIdx !== -1) {
        out += line.slice(i, closeIdx + ticks.length)
        i = closeIdx + ticks.length
        continue
      }
      out += ticks
      i = tickEnd
      continue
    }

    // Match [[target]] or [[target|alias]]
    if (line[i] === '[' && line[i + 1] === '[') {
      const closeIdx = line.indexOf(']]', i + 2)
      if (closeIdx !== -1) {
        const inner = line.slice(i + 2, closeIdx)
        if (!inner.includes('[') && !inner.includes('\n')) {
          const pipeIdx = inner.indexOf('|')
          const rawTarget = pipeIdx >= 0 ? inner.slice(0, pipeIdx) : inner
          const aliasPart = pipeIdx >= 0 ? inner.slice(pipeIdx) : ''
          const trimmedTarget = rawTarget.trim()
          if (trimmedTarget.toLowerCase() === oldLower) {
            out += `[[${newTitle}${aliasPart}]]`
            replacements++
            i = closeIdx + 2
            continue
          }
          const hashIdx = trimmedTarget.indexOf('#')
          if (hashIdx > 0) {
            const notePart = trimmedTarget.slice(0, hashIdx).trim()
            const sectionPart = trimmedTarget.slice(hashIdx)
            if (notePart.toLowerCase() === oldLower) {
              out += `[[${newTitle}${sectionPart}${aliasPart}]]`
              replacements++
              i = closeIdx + 2
              continue
            }
          }
        }
      }
    }

    out += line[i]
    i++
  }

  return { line: out, replacements }
}

/**
 * Rewrite all WikiLinks referencing `oldTitle` to `newTitle` inside a Markdown document.
 * Case-insensitive match on trimmed target title; ignores fenced code blocks and inline code.
 */
export function rewriteWikiLinksInMarkdown(
  markdown: string,
  oldTitle: string,
  newTitle: string
): WikiLinkRewriteResult {
  const cleanOld = oldTitle.trim()
  const cleanNew = newTitle.trim()
  if (!markdown || !cleanOld || !cleanNew || cleanOld.toLowerCase() === cleanNew.toLowerCase()) {
    return { content: markdown, replacements: 0 }
  }

  const oldLower = cleanOld.toLowerCase()
  const lines = markdown.split('\n')
  let inFence = false
  let fenceChar = ''
  let fenceLen = 0
  let totalReplacements = 0

  const resultLines = lines.map((line) => {
    const trimmed = line.trimStart()
    if (!inFence) {
      const openMatch = /^(`{3,}|~{3,})/.exec(trimmed)
      if (openMatch) {
        inFence = true
        fenceChar = openMatch[1][0]
        fenceLen = openMatch[1].length
        return line
      }
    } else {
      const closeRe = new RegExp(`^${fenceChar}{${fenceLen},}\\s*$`)
      if (closeRe.test(trimmed)) {
        inFence = false
        fenceChar = ''
        fenceLen = 0
      }
      return line
    }

    if (!line.includes('[[')) return line
    const res = rewriteLineOutsideInlineCode(line, oldLower, cleanNew)
    totalReplacements += res.replacements
    return res.line
  })

  if (totalReplacements === 0) {
    return { content: markdown, replacements: 0 }
  }
  return {
    content: resultLines.join('\n'),
    replacements: totalReplacements
  }
}
