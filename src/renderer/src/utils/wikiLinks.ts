import MarkdownIt from 'markdown-it'

export interface WikiLink {
  title: string
  alias: string | null
}

// Let the Markdown parser handle fenced, indented, nested and inline code before
// recognizing wiki links. The custom inline rule also respects escaped brackets.
const parser = new MarkdownIt({ html: true })
parser.inline.ruler.before('link', 'mv_extract_wiki_link', (state, silent) => {
  if (!state.src.startsWith('[[', state.pos)) return false
  const end = state.src.indexOf(']]', state.pos + 2)
  if (end < 0) return false
  const raw = state.src.slice(state.pos + 2, end)
  if (!raw || /[\[\]\r\n]/.test(raw)) return false
  if (!silent) {
    const token = state.push('mv_extract_wiki_link', '', 0)
    token.content = raw
  }
  state.pos = end + 2
  return true
})

export function extractWikiLinks(markdown: string): WikiLink[] {
  const links = new Map<string, WikiLink>()
  for (const block of parser.parse(markdown, {})) {
    for (const token of block.children ?? []) {
      if (token.type !== 'mv_extract_wiki_link') continue
      const [rawTitle, ...aliasParts] = token.content.split('|')
      const title = rawTitle.trim()
      const key = title.toLocaleLowerCase()
      if (title && !links.has(key)) links.set(key, { title, alias: aliasParts.join('|').trim() || null })
    }
  }
  return [...links.values()]
}
