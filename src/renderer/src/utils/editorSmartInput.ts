/**
 * Lightweight, allocation-free helpers for unified smart typing & URL pasting
 * across both WYSIWYG (ProseMirror) and Split Source (CodeMirror) editors.
 */

export const RICH_AUTO_PAIRS: Readonly<Record<string, string>> = {
  '(': ')',
  '[': ']',
  '{': '}',
  '（': '）',
  '【': '】',
  '「': '」',
  '《': '》'
}

export const RICH_CLOSING_PAIR_CHARS = new Set(Object.values(RICH_AUTO_PAIRS))

export const RICH_SELECTION_WRAP_PAIRS: Readonly<Record<string, string>> = {
  ...RICH_AUTO_PAIRS,
  '"': '"',
  "'": "'",
  '“': '”'
}

export const CODE_SELECTION_WRAP_PAIRS: Readonly<Record<string, string>> = {
  ...RICH_SELECTION_WRAP_PAIRS,
  '`': '`',
  '*': '*',
  '~': '~',
  '_': '_',
  '=': '='
}

/**
 * Parses a clipboard plain-text string as a single pasteable URL (`http:`, `https:`, `mailto:`, or `www.`).
 * Rejects multiline text, strings containing whitespace, oversized text, or invalid URLs.
 */
export function parseSinglePasteUrl(raw: string): string | null {
  if (!raw || raw.length > 4096) return null
  const trimmed = raw.trim()
  if (!trimmed || /\s/.test(trimmed)) return null
  if (/^mailto:/i.test(trimmed)) {
    const addr = trimmed.slice(7)
    return addr.includes('@') && addr.length >= 3 ? trimmed : null
  }
  const normalized = /^www\.[^\s/]+\.[^\s]+$/i.test(trimmed) ? `https://${trimmed}` : trimmed
  if (!/^https?:\/\//i.test(normalized)) return null
  try {
    const parsed = new URL(normalized)
    if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.hostname.length > 0) {
      return normalized
    }
  } catch {
    return null
  }
  return null
}

/**
 * Formats a Markdown inline link `[label](url)`, escaping unescaped `]` in the label
 * and wrapping URLs containing parentheses in angle brackets per CommonMark.
 */
export function formatMarkdownLink(label: string, url: string): string {
  const safeLabel = label.replace(/\\?\]/g, (match) => (match.startsWith('\\') ? match : '\\]'))
  const safeUrl = /[()\s]/.test(url) ? `<${url}>` : url
  return `[${safeLabel}](${safeUrl})`
}

export interface LineReadableDoc {
  readonly lines: number
  line(number: number): { readonly from: number; readonly to: number; readonly text: string }
  lineAt(pos: number): { readonly number: number }
}

/**
 * Checks whether `pos` lies inside a fenced code block (``` or ~~~) by walking
 * CodeMirror rope lines directly without flattening the whole document to a string.
 */
export function isDocPosInsideCodeFence(doc: LineReadableDoc, pos: number): boolean {
  const clamped = Math.max(0, pos)
  const targetLine = doc.lineAt(clamped).number
  let openChar = ''
  let openLen = 0
  for (let i = 1; i < targetLine; i++) {
    const lineText = doc.line(i).text
    const match = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(lineText)
    if (!match) continue
    const fence = match[1]
    const ch = fence[0]
    if (!openChar) {
      // Backtick info strings cannot contain backticks per CommonMark
      if (ch === '`' && match[2].includes('`')) continue
      openChar = ch
      openLen = fence.length
    } else if (ch === openChar && fence.length >= openLen && match[2].trim() === '') {
      openChar = ''
      openLen = 0
    }
  }
  return openChar !== ''
}
