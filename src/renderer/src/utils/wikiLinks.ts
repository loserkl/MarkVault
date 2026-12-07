export interface WikiLink {
  title: string
  alias: string | null
}

export function extractWikiLinks(markdown: string): WikiLink[] {
  const links = new Map<string, WikiLink>()
  let fence: { character: string; length: number } | null = null
  for (const line of markdown.split(/\r?\n/)) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)
    if (fence) {
      if (marker && marker[1][0] === fence.character && marker[1].length >= fence.length && !marker[2].trim()) fence = null
      continue
    }
    if (marker) {
      fence = { character: marker[1][0], length: marker[1].length }
      continue
    }
    if (/^( {4}|\t)/.test(line)) continue
    const text = line.replace(/(`+)[^\n]*?\1/g, '')
    for (const match of text.matchAll(/(?<!\\)\[\[([^\[\]\n|]+)(?:\|([^\[\]\n]*))?\]\]/g)) {
      const title = match[1].trim()
      const key = title.toLocaleLowerCase()
      if (title && !links.has(key)) links.set(key, { title, alias: match[2]?.trim() || null })
    }
  }
  return [...links.values()]
}
