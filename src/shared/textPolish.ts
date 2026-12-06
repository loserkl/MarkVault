/**
 * One-click CJK / Markdown typography polish ("盘古之白" + whitespace cleanup).
 * Strictly preserves YAML frontmatter, fenced code blocks, display/inline math,
 * inline code spans, URLs, Markdown links/images, WikiLinks, HTML tags, and
 * Markdown two-space hard line breaks.
 */

export interface TypographyPolishResult {
  content: string
  changeCount: number
  spacingFixes: number
  blankLineFixes: number
}

const CJK = '\\u4e00-\\u9fff\\u3400-\\u4dbf\\uf900-\\ufaff'
const CJK_TO_ALNUM_RE = new RegExp(`([${CJK}])([A-Za-z0-9])`, 'g')
const ALNUM_TO_CJK_RE = new RegExp(`([A-Za-z0-9%])([${CJK}])`, 'g')
const CJK_SPACE_BEFORE_PUNCT_RE = new RegExp(`([${CJK}])[ \\t]+([，。！？；：、）】》」』])`, 'g')
const CJK_SPACE_AFTER_PUNCT_RE = new RegExp(`([，。！？；：、（【《「『])[ \\t]+([${CJK}])`, 'g')

// Protected inline tokens (never apply spacing changes inside these spans)
const INLINE_PROTECTED_RE =
  /(`+[^`]*?`+|\$\$[^$\n]+\$\$|\$(?!\s)[^$\n]+?(?<!\s)\$|!?\[[^\]\n]*\]\([^)\n]+\)|\[\[[^\]\n]+\]\]|https?:\/\/[^\s<>()]+|<\/?[a-zA-Z][^>\n]*>)/g

function polishProseFragment(fragment: string): { text: string; fixes: number } {
  let fixes = 0
  let out = fragment

  out = out.replace(CJK_TO_ALNUM_RE, (_m, a: string, b: string) => {
    fixes++
    return `${a} ${b}`
  })

  out = out.replace(ALNUM_TO_CJK_RE, (_m, a: string, b: string) => {
    fixes++
    return `${a} ${b}`
  })

  out = out.replace(CJK_SPACE_BEFORE_PUNCT_RE, (_m, a: string, b: string) => {
    fixes++
    return `${a}${b}`
  })

  out = out.replace(CJK_SPACE_AFTER_PUNCT_RE, (_m, a: string, b: string) => {
    fixes++
    return `${a}${b}`
  })

  return { text: out, fixes }
}

function polishSingleLine(line: string): { line: string; fixes: number } {
  // Skip Markdown table separator lines (e.g. | :--- | :---: |)
  if (/^\s*\|?[\s:-]+\|[\s|:-]*$/.test(line)) {
    return { line, fixes: 0 }
  }

  let fixes = 0
  let working = line

  // Normalize excessive spaces after ATX heading markers (e.g. `##   标题` -> `## 标题`)
  working = working.replace(/^(#{1,6})[ \t]{2,}/, (_m, hashes: string) => {
    fixes++
    return `${hashes} `
  })

  // Trim trailing whitespace on blank lines, or trailing tabs / single stray spaces / 3+ spaces,
  // while preserving exact 2-space Markdown hard line breaks (`  `) on non-blank lines.
  if (/^[ \t]+$/.test(working)) {
    fixes++
    return { line: '', fixes }
  }
  const trailingMatch = /([ \t]+)$/.exec(working)
  if (trailingMatch) {
    const trail = trailingMatch[1]
    if (trail !== '  ') {
      working = working.slice(0, -trail.length)
      fixes++
    }
  }

  // Split by protected inline tokens and polish only unprotected prose segments
  let out = ''
  let lastIndex = 0
  INLINE_PROTECTED_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = INLINE_PROTECTED_RE.exec(working)) !== null) {
    if (match.index > lastIndex) {
      const seg = polishProseFragment(working.slice(lastIndex, match.index))
      out += seg.text
      fixes += seg.fixes
    }
    out += match[0]
    lastIndex = match.index + match[0].length
  }
  if (lastIndex < working.length) {
    const seg = polishProseFragment(working.slice(lastIndex))
    out += seg.text
    fixes += seg.fixes
  }

  return { line: out, fixes }
}

/**
 * Polish Chinese/English spacing and whitespace hygiene across a Markdown document.
 * Guaranteed idempotent: calling it a second time yields `changeCount === 0`.
 */
export function polishMarkdownTypography(markdown: string): TypographyPolishResult {
  if (!markdown) {
    return { content: '', changeCount: 0, spacingFixes: 0, blankLineFixes: 0 }
  }

  const normalized = markdown.replace(/\r\n/g, '\n')
  const lines = normalized.split('\n')

  let i = 0
  const outLines: string[] = []
  let spacingFixes = 0
  let blankLineFixes = 0

  // 1. Preserve YAML frontmatter at top of file verbatim
  if (lines[0]?.trim() === '---') {
    let fmEnd = -1
    for (let k = 1; k < lines.length; k++) {
      if (lines[k].trim() === '---' || lines[k].trim() === '...') {
        fmEnd = k
        break
      }
    }
    if (fmEnd > 0) {
      for (let k = 0; k <= fmEnd; k++) outLines.push(lines[k])
      i = fmEnd + 1
    }
  }

  let inFence = false
  let fenceChar = ''
  let fenceLen = 0
  let inMathBlock = false
  let consecutiveBlanks = 0

  for (; i < lines.length; i++) {
    const rawLine = lines[i]
    const trimmed = rawLine.trimStart()

    // Fenced code blocks
    if (!inMathBlock) {
      if (!inFence) {
        const openMatch = /^(`{3,}|~{3,})/.exec(trimmed)
        if (openMatch) {
          inFence = true
          fenceChar = openMatch[1][0]
          fenceLen = openMatch[1].length
          consecutiveBlanks = 0
          outLines.push(rawLine)
          continue
        }
      } else {
        const closeRe = new RegExp(`^${fenceChar}{${fenceLen},}\\s*$`)
        if (closeRe.test(trimmed)) {
          inFence = false
          fenceChar = ''
          fenceLen = 0
        }
        outLines.push(rawLine)
        continue
      }
    }

    // Display math blocks ($$ ... $$)
    if (!inFence) {
      const stripped = rawLine.trim()
      if (!inMathBlock && stripped.startsWith('$$')) {
        consecutiveBlanks = 0
        outLines.push(rawLine)
        if (!(stripped.length > 4 && stripped.endsWith('$$'))) {
          inMathBlock = true
        }
        continue
      }
      if (inMathBlock) {
        outLines.push(rawLine)
        if (stripped.endsWith('$$')) {
          inMathBlock = false
        }
        continue
      }
    }

    const res = polishSingleLine(rawLine)
    spacingFixes += res.fixes

    // Collapse multiple consecutive blank lines outside code/math blocks
    if (res.line === '') {
      consecutiveBlanks++
      if (consecutiveBlanks > 1) {
        blankLineFixes++
        continue
      }
      outLines.push('')
    } else {
      consecutiveBlanks = 0
      outLines.push(res.line)
    }
  }

  const finalContent = outLines.join('\n')
  const changeCount = spacingFixes + blankLineFixes
  return {
    content: finalContent === normalized ? markdown : finalContent,
    changeCount: finalContent === normalized ? 0 : changeCount,
    spacingFixes,
    blankLineFixes
  }
}
