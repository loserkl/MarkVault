import MarkdownIt from 'markdown-it'

const parser = new MarkdownIt()

export function hasUnfinishedTask(markdown: string): boolean {
  const tokens = parser.parse(markdown, {})
  for (let index = 0; index < tokens.length - 2; index++) {
    if (tokens[index].type !== 'list_item_open') continue
    if (tokens[index + 1].type === 'paragraph_open' && /^\[ \]\s+\S/.test(tokens[index + 2].content)) return true
  }
  return false
}
