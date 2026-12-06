/**
 * Safe Markdown WikiLink rewriting utilities.
 * Rewrites `[[Old Title]]` (and `[[Old Title|Alias]]`) to `[[New Title]]`
 * while strictly skipping fenced code blocks and inline code spans.
 */

export interface WikiLinkRewriteResult {
  content: string
  replacements: number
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
          if (rawTarget.trim().toLowerCase() === oldLower) {
            out += `[[${newTitle}${aliasPart}]]`
            replacements++
            i = closeIdx + 2
            continue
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
