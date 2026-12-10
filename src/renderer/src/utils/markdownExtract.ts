import MarkdownIt from 'markdown-it'

export const MARKDOWN_EXTRACT_INPUT_LIMIT = 120_000

export type LinkOutput = 'markdown' | 'url'
export type TaskFilter = 'all' | 'open' | 'completed'

interface CollectedLink {
  url: string
  label: string
}

interface CollectedTask {
  checked: boolean
  text: string
}

const markdown = new MarkdownIt({ html: true })
markdown.linkify.set({ fuzzyLink: false, fuzzyEmail: false, fuzzyIP: false })

function addLink(links: Map<string, CollectedLink>, href: string, label = ''): void {
  if (!/^https?:\/\//i.test(href)) return
  const url = URL.parse(href)?.href
  if (!url) return

  const existing = links.get(url)
  if (!existing || (!existing.label && label)) links.set(url, { url, label })
}

export function collectMarkdownLinks(source: string): CollectedLink[] {
  const links = new Map<string, CollectedLink>()
  for (const block of markdown.parse(source, {})) {
    const tokens = block.children
    if (!tokens) continue

    for (let index = 0; index < tokens.length; index++) {
      const token = tokens[index]
      if (token.type === 'text') {
        // Bare links in Chinese prose can run into punctuation with no intervening space.
        for (const segment of token.content.split(/[。，、；：！？「」『』“”（）【】《》]/)) {
          if (!/https?:\/\//i.test(segment)) continue
          for (const match of markdown.linkify.match(segment) ?? []) {
            addLink(links, match.url)
          }
        }
      }

      if (token.type === 'link_open') {
        const href = token.attrGet('href') ?? ''
        const labelParts: string[] = []
        while (++index < tokens.length && tokens[index].type !== 'link_close') {
          const child = tokens[index]
          if (child.type === 'text' || child.type === 'code_inline' || child.type === 'image') {
            labelParts.push(child.content)
          } else if (child.type === 'softbreak' || child.type === 'hardbreak') {
            labelParts.push(' ')
          }
        }
        const label = token.info === 'auto' ? '' : labelParts.join('').replace(/\s+/g, ' ').trim()
        addLink(links, href, label)
      }
    }
  }
  return [...links.values()]
}

export function formatCollectedLinks(links: readonly CollectedLink[], output: LinkOutput): string {
  return links.map(({ url, label }) => {
    if (output === 'url') return url
    if (!label) return '- <' + url + '>'
    const escaped = label.replace(/[\\\x60*_{}[\]<>~!&]/g, '\\$&')
    return '- [' + escaped + '](<' + url + '>)'
  }).join('\n')
}

export function collectMarkdownTasks(source: string): CollectedTask[] {
  const tokens = markdown.parse(source, {})
  const tasks: CollectedTask[] = []
  for (let index = 2; index < tokens.length; index++) {
    if (
      tokens[index].type !== 'inline' ||
      tokens[index - 1].type !== 'paragraph_open' ||
      tokens[index - 2].type !== 'list_item_open'
    ) continue

    const content = tokens[index].content
    const marker = /^\[([ xX])\]\s+/.exec(content)
    if (!marker) continue
    const text = content.slice(marker[0].length).trim()
    if (text) tasks.push({ checked: marker[1] !== ' ', text })
  }
  return tasks
}

export function formatCollectedTasks(tasks: readonly CollectedTask[], filter: TaskFilter) {
  const completed = tasks.filter(({ checked }) => checked).length
  const selected = filter === 'all' ? tasks : tasks.filter(({ checked }) => checked === (filter === 'completed'))
  const text = selected
    .map((task) => '- [' + (task.checked ? 'x' : ' ') + '] ' + task.text.replace(/\n/g, '\n  '))
    .join('\n')
  return { text, completed, shown: selected.length }
}
