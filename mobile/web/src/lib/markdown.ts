import MarkdownIt from 'markdown-it'
import hljs from 'highlight.js/lib/common'
import katex from 'katex'
import sanitizeHtml from 'sanitize-html'
import {
  createHeadingSlugGenerator,
  formatWikiLinkDisplay,
  parseWikiLinkRaw
} from '@shared/wikiLinks'

export interface RenderedHeading {
  level: number
  text: string
  slug: string
}

export interface RenderedMarkdownResult {
  html: string
  headings: RenderedHeading[]
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function extractVaultAssetRelPath(rawSrc: string): string | null {
  const s = rawSrc.trim()
  if (!s) return null
  if (/^vault-asset:\/\//i.test(s)) {
    const clean = s.replace(/^vault-asset:\/\/(?:local\/)?/i, '').replace(/^\/+/, '')
    return clean.startsWith('assets/') ? clean : null
  }
  const rel = s.replace(/\\/g, '/').replace(/^\.\//, '')
  return /^assets\//i.test(rel) ? rel : null
}

function rewriteAssetSrc(rawSrc: string, directMode: boolean): { src: string; vaultRelPath: string | null } {
  const vaultRelPath = extractVaultAssetRelPath(rawSrc)
  if (vaultRelPath) {
    if (directMode) {
      return {
        src: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
        vaultRelPath
      }
    }
    return { src: `/api/assets/${encodeURI(vaultRelPath)}`, vaultRelPath }
  }
  return { src: rawSrc.trim(), vaultRelPath: null }
}

function renderLatexInline(expr: string, displayMode: boolean): string {
  try {
    return katex.renderToString(expr.trim(), {
      displayMode,
      throwOnError: false,
      strict: false
    })
  } catch {
    return escapeHtml(expr)
  }
}

function preprocessMathAndWikiLinks(md: string): {
  source: string
  placeholders: Map<string, string>
} {
  const placeholders = new Map<string, string>()
  let counter = 0
  const stash = (html: string) => {
    const key = `MVPH${counter++}ENDPH`
    placeholders.set(key, html)
    return key
  }

  // Split around fenced code blocks and inline code so we never touch code examples
  const lines = md.split(/\r?\n/)
  let inFence = false
  let fenceChar = ''
  let fenceLen = 0
  const outLines: string[] = []
  let mathBlockBuffer: string[] | null = null

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line)
    if (fenceMatch && !mathBlockBuffer) {
      const marker = fenceMatch[1]
      if (!inFence) {
        inFence = true
        fenceChar = marker[0]
        fenceLen = marker.length
      } else if (marker[0] === fenceChar && marker.length >= fenceLen) {
        inFence = false
      }
      outLines.push(line)
      continue
    }
    if (inFence) {
      outLines.push(line)
      continue
    }

    // Block math $$ ... $$
    if (/^\s*\$\$\s*$/.test(line)) {
      if (!mathBlockBuffer) {
        mathBlockBuffer = []
      } else {
        const html = `<div class="mv-math-block">${renderLatexInline(mathBlockBuffer.join('\n'), true)}</div>`
        outLines.push(stash(html))
        mathBlockBuffer = null
      }
      continue
    }
    if (mathBlockBuffer) {
      mathBlockBuffer.push(line)
      continue
    }

    // Preserve inline code segments while replacing [[WikiLinks]] and inline $math$
    const segments = line.split(/(`[^`]+`)/g)
    const transformed = segments
      .map((seg) => {
        if (seg.startsWith('`') && seg.endsWith('`')) return seg
        let next = seg.replace(/\[\[([^\]\n]+)\]\]/g, (_m, inner: string) => {
          const parsed = parseWikiLinkRaw(inner)
          const label = escapeHtml(formatWikiLinkDisplay(inner))
          const targetAttr = escapeHtml(parsed.rawTarget)
          return stash(
            `<button type="button" class="mv-wikilink" data-wikilink="${targetAttr}">${label}</button>`
          )
        })
        next = next.replace(/(?<!\\)\$([^$\n]+?)(?<!\\)\$/g, (_m, expr: string) => {
          if (/^\s|\s$/.test(expr) || /^\d/.test(expr.trim()) && expr.trim().length < 4) {
            return _m
          }
          return stash(`<span class="mv-math-inline">${renderLatexInline(expr, false)}</span>`)
        })
        return next
      })
      .join('')
    outLines.push(transformed)
  }

  if (mathBlockBuffer) {
    outLines.push('$$', ...mathBlockBuffer)
  }

  return { source: outLines.join('\n'), placeholders }
}

export function renderMobileMarkdown(rawMd: string, directMode = false): RenderedMarkdownResult {
  const headings: RenderedHeading[] = []
  const slugGen = createHeadingSlugGenerator()

  // Strip frontmatter if present
  const bodyMd = rawMd.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '')
  const { source, placeholders } = preprocessMathAndWikiLinks(bodyMd)

  const md = new MarkdownIt({
    html: false,
    linkify: true,
    breaks: true,
    typographer: false
  })

  // Deterministic heading slugs for TOC navigation
  md.renderer.rules.heading_open = (tokens, idx, options, _env, self) => {
    const token = tokens[idx]
    const level = Number(token.tag.slice(1)) || 1
    const inline = tokens[idx + 1]
    const text = inline?.content?.trim() || ''
    const slug = slugGen.next(text || `section-${idx}`)
    headings.push({ level, text: text || `章节 ${headings.length + 1}`, slug })
    token.attrSet('id', slug)
    return self.renderToken(tokens, idx, options)
  }

  // Rewrite vault image paths cleanly
  const defaultImg =
    md.renderer.rules.image ||
    ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options))
  md.renderer.rules.image = (tokens, idx, options, env, self) => {
    const token = tokens[idx]
    const rawSrc = token.attrGet('src') || ''
    const { src, vaultRelPath } = rewriteAssetSrc(rawSrc, directMode)
    token.attrSet('src', src)
    if (vaultRelPath) token.attrSet('data-vault-asset', vaultRelPath)
    token.attrSet('loading', 'lazy')
    return defaultImg(tokens, idx, options, env, self)
  }

  // External links open safely in new tab
  const defaultLinkOpen =
    md.renderer.rules.link_open ||
    ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options))
  md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
    const token = tokens[idx]
    const href = token.attrGet('href') || ''
    if (/^https?:\/\//i.test(href)) {
      token.attrSet('target', '_blank')
      token.attrSet('rel', 'noopener noreferrer')
    }
    return defaultLinkOpen(tokens, idx, options, env, self)
  }

  // Interactive task checkboxes with original Markdown lineIndex (aligned with VaultDatabase.toggleNoteTaskLine)
  const frontmatterLineOffset = rawMd.length - bodyMd.length > 0
    ? rawMd.slice(0, rawMd.length - bodyMd.length).split(/\r?\n/).length - 1
    : 0

  md.core.ruler.after('inline', 'mv_task_lists', (state) => {
    const tokens = state.tokens
    for (let i = 2; i < tokens.length; i++) {
      if (
        tokens[i].type === 'inline' &&
        tokens[i - 1].type === 'paragraph_open' &&
        tokens[i - 2].type === 'list_item_open'
      ) {
        const inlineToken = tokens[i]
        const match = /^\[([ xX])\]\s+/.exec(inlineToken.content)
        if (!match) continue
        const checked = match[1].toLowerCase() === 'x'
        const lineIndex = (tokens[i - 2].map?.[0] ?? 0) + frontmatterLineOffset
        tokens[i - 2].attrJoin('class', checked ? 'mv-task-item checked' : 'mv-task-item')
        inlineToken.content = inlineToken.content.slice(match[0].length)
        if (inlineToken.children && inlineToken.children.length > 0) {
          const first = inlineToken.children[0]
          if (first.type === 'text') {
            first.content = first.content.replace(/^\[([ xX])\]\s+/, '')
          }
          const cbToken = new state.Token('html_inline', '', 0)
          cbToken.content = `<input type="checkbox" class="mv-task-checkbox" data-task-line="${lineIndex}" ${checked ? 'checked' : ''} /><span>`
          const closeSpan = new state.Token('html_inline', '', 0)
          closeSpan.content = '</span>'
          inlineToken.children.unshift(cbToken)
          inlineToken.children.push(closeSpan)
        }
      }
    }
  })

  // Code blocks with language label + 1-tap Copy button
  md.renderer.rules.fence = (tokens, idx) => {
    const token = tokens[idx]
    const lang = (token.info || '').trim().split(/\s+/)[0].toLowerCase()
    const rawCode = token.content
    let highlighted = ''
    if (lang && hljs.getLanguage(lang)) {
      try {
        highlighted = hljs.highlight(rawCode, { language: lang, ignoreIllegals: true }).value
      } catch {
        highlighted = escapeHtml(rawCode)
      }
    } else {
      highlighted = escapeHtml(rawCode)
    }
    const label = escapeHtml(lang || 'code')
    return (
      `<div class="mv-code-block">` +
      `<div class="mv-code-head"><span>${label}</span>` +
      `<button type="button" class="mv-code-copy" data-copy-code="1">复制</button></div>` +
      `<pre><code class="hljs">${highlighted}</code></pre></div>`
    )
  }

  let html = md.render(source)
  for (const [key, val] of placeholders.entries()) {
    html = html.split(key).join(val)
  }

  // Strict XSS sanitization while keeping KaTeX, Highlight.js, Task Checkboxes, and WikiLinks
  const cleanHtml = sanitizeHtml(html, {
    allowedTags: sanitizeHtml.defaults.allowedTags.concat([
      'img',
      'input',
      'button',
      'span',
      'div',
      'h1',
      'h2',
      'h3',
      'h4',
      'h5',
      'h6',
      'del',
      's',
      'mark',
      'math',
      'semantics',
      'mrow',
      'mi',
      'mo',
      'mn',
      'msup',
      'msub',
      'mfrac',
      'msqrt',
      'mtext',
      'annotation',
      'svg',
      'path',
      'line'
    ]),
    allowedAttributes: {
      '*': ['class', 'id', 'style'],
      a: ['href', 'name', 'target', 'rel'],
      img: ['src', 'alt', 'title', 'loading', 'data-vault-asset'],
      input: ['type', 'checked', 'data-task-line'],
      button: ['type', 'data-copy-code', 'data-wikilink'],
      svg: ['viewbox', 'width', 'height', 'preserveaspectratio'],
      path: ['d']
    },
    allowedSchemes: ['http', 'https', 'mailto', 'data'],
    allowProtocolRelative: false
  })

  return { html: cleanHtml, headings }
}
