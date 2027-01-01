import type MarkdownIt from 'markdown-it'

const MARKDOWN_FENCE_LANGS = new Set(['md', 'markdown'])

export const MAX_MARKDOWN_FENCE_UNWRAP_DEPTH = 4

/**
 * Input-rule regexes for creating fenced code blocks in Tiptap while excluding `md` / `markdown`
 * so Markdown fences are never created as code blocks.
 */
export const CODE_BLOCK_BACKTICK_INPUT_REGEX = /^```(?!(?:markdown|md)[\s\n])([a-z]+)?[\s\n]$/i
export const CODE_BLOCK_TILDE_INPUT_REGEX = /^~~~(?!(?:markdown|md)[\s\n])([a-z]+)?[\s\n]$/i

/**
 * Returns true when a fenced code block language / info string identifies Markdown (`md` or `markdown`).
 * Such fences are parsed directly as Markdown rather than displayed as a code block.
 */
export function isMarkdownFenceLanguage(raw: string | null | undefined): boolean {
  if (!raw) return false
  const firstToken = raw.trim().split(/\s+/)[0]?.toLowerCase() ?? ''
  return MARKDOWN_FENCE_LANGS.has(firstToken)
}

export const MAX_CODE_FENCE_TITLE_LEN = 120

const FENCE_TITLE_ATTR_RE = /(?:^|\s)(?:title|filename|file)=(?:"([^"]*)"|'([^']*)'|([^\s"']+))/i

function sanitizeFenceTitle(raw: string): string {
  return raw
    .replace(/[\r\n\t\0-\x1f\x7f"]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_CODE_FENCE_TITLE_LEN)
}

/**
 * Parses a Markdown fenced code info string such as `ts title="src/main/index.ts"`
 * or `sql file=query.sql` into normalized `{ lang, title }`.
 */
export function parseCodeFenceInfo(rawInfo: string | null | undefined): {
  lang: string
  title: string
} {
  const info = (rawInfo ?? '').trim()
  if (!info) return { lang: '', title: '' }
  const firstSpace = info.search(/\s/)
  const rawLang = firstSpace === -1 ? info : info.slice(0, firstSpace)
  const rest = firstSpace === -1 ? '' : info.slice(firstSpace + 1)
  const lang = rawLang.toLowerCase()
  const titleMatch = rest ? FENCE_TITLE_ATTR_RE.exec(rest) : null
  const rawTitle = titleMatch ? (titleMatch[1] ?? titleMatch[2] ?? titleMatch[3] ?? '') : ''
  return {
    lang,
    title: sanitizeFenceTitle(rawTitle)
  }
}

/**
 * Serializes `{ lang, title }` back into a standard Markdown fence info string.
 * Always emits a language token when `title` is present so external parsers never
 * misread `title="..."` as the code language.
 */
export function formatCodeFenceInfo(lang: string, title?: string | null): string {
  const trimmedLang = (lang ?? '').trim()
  const cleanLang =
    trimmedLang === 'auto' || isMarkdownFenceLanguage(trimmedLang) ? '' : trimmedLang
  const cleanTitle = title ? sanitizeFenceTitle(title) : ''
  if (!cleanTitle) return cleanLang
  return `${cleanLang || 'text'} title="${cleanTitle}"`
}

type MdToken = ReturnType<MarkdownIt['parse']>[number]

function unwrapTokens(
  tokens: MdToken[],
  md: MarkdownIt,
  env: unknown,
  depth: number
): MdToken[] {
  let hasMarkdownFence = false
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]
    if (tok.type === 'fence' && isMarkdownFenceLanguage(tok.info)) {
      hasMarkdownFence = true
      break
    }
  }
  if (!hasMarkdownFence) return tokens

  const out: MdToken[] = []
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]
    if (tok.type !== 'fence' || !isMarkdownFenceLanguage(tok.info)) {
      out.push(tok)
      continue
    }

    if (depth >= MAX_MARKDOWN_FENCE_UNWRAP_DEPTH) {
      tok.info = 'text'
      out.push(tok)
      continue
    }

    const innerSrc = tok.content
    if (!innerSrc || !innerSrc.trim()) {
      continue
    }

    const innerTokens: MdToken[] = []
    md.block.parse(innerSrc, md, env, innerTokens)
    const lineOffset = tok.map ? tok.map[0] + 1 : 0
    for (let j = 0; j < innerTokens.length; j++) {
      const child = innerTokens[j]
      if (tok.level > 0) {
        child.level += tok.level
      }
      if (lineOffset > 0 && child.map) {
        child.map = [child.map[0] + lineOffset, child.map[1] + lineOffset]
      }
    }

    const unwrapped = unwrapTokens(innerTokens, md, env, depth + 1)
    for (let j = 0; j < unwrapped.length; j++) {
      out.push(unwrapped[j])
    }
  }
  return out
}

/**
 * markdown-it plugin that directly parses `md` / `markdown` fenced code blocks as native Markdown
 * instead of rendering them as code blocks.
 *
 * Register AFTER other `core.ruler.after('block', ...)` plugins (e.g. `tableLayoutPlugin`) so it runs
 * immediately after `block` tokenization and before `mv_table_layout`, `inline`, task lists, and callouts.
 */
export function unwrapMarkdownFencePlugin(md: MarkdownIt): void {
  md.core.ruler.after('block', 'mv_unwrap_markdown_fence', (state) => {
    state.tokens = unwrapTokens(state.tokens, state.md, state.env, 0)
  })
}
