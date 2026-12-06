import MarkdownIt from 'markdown-it'
// @ts-ignore markdown-it-task-lists lacks bundled types
import taskLists from 'markdown-it-task-lists'
import hljs from 'highlight.js'

export interface TocHeading {
  level: number
  text: string
  id: string
}

export function renderMarkdownWithToc(markdown: string): { html: string; headings: TocHeading[] } {
  const headings: TocHeading[] = []
  let headingCounter = 0

  const md: MarkdownIt = new MarkdownIt({
    html: true,
    linkify: true,
    breaks: false,
    highlight(str: string, lang: string): string {
      if (lang && hljs.getLanguage(lang)) {
        try {
          return `<pre class="hljs"><code>${hljs.highlight(str, { language: lang, ignoreIllegals: true }).value}</code></pre>`
        } catch {
          // ignore
        }
      }
      return `<pre class="hljs"><code>${md.utils.escapeHtml(str)}</code></pre>`
    }
  })

  md.use(taskLists, { enabled: true, label: false })

  // Inject deterministic heading IDs for TOC smooth scroll
  const defaultHeadingOpen =
    md.renderer.rules.heading_open ||
    ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options))

  md.renderer.rules.heading_open = (tokens, idx, options, env, self) => {
    const token = tokens[idx]
    const level = parseInt(token.tag.slice(1), 10) || 1
    const nextToken = tokens[idx + 1]
    const text = nextToken ? nextToken.content.trim() : ''
    const id = `heading-${headingCounter++}`
    token.attrSet('id', id)
    if (text) {
      headings.push({ level, text, id })
    }
    return defaultHeadingOpen(tokens, idx, options, env, self)
  }

  // Rewrite local vault relative paths assets/... -> vault-asset://vault/assets/...
  const defaultImage =
    md.renderer.rules.image ||
    ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options))

  md.renderer.rules.image = (tokens, idx, options, env, self) => {
    const token = tokens[idx]
    const srcIdx = token.attrIndex('src')
    if (srcIdx >= 0 && token.attrs) {
      const rawSrc = token.attrs[srcIdx][1]
      const cleaned = rawSrc.replace(/^\.\//, '')
      if (cleaned.startsWith('assets/')) {
        token.attrs[srcIdx][1] = `vault-asset://vault/${cleaned}`
      }
    }
    return defaultImage(tokens, idx, options, env, self)
  }

  let html = md.render(markdown || '')

  // Also rewrite raw <img src="assets/..."> in HTML blocks
  html = html.replace(/src="(?:\.\/)?(assets\/[^"]+)"/gi, 'src="vault-asset://vault/$1"')

  // Mark task checkboxes with sequential data-task-index so preview clicks can toggle Markdown cleanly
  let taskIdx = 0
  html = html.replace(/<input([^>]*class="task-list-item-checkbox"[^>]*)>/gi, (_m, attrs: string) => {
    const cleaned = attrs.replace(/\sdisabled(?:="")?/gi, '')
    return `<input data-task-index="${taskIdx++}"${cleaned}>`
  })

  return { html, headings }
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
