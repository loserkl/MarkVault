import { cardRatios, cardWidth, type TextCard } from './textCardTemplates'

export interface Run {
  text: string
  bold: boolean
}
export interface CardLine {
  kind: 'heading' | 'list' | 'quote' | 'rule' | 'body'
  runs: Run[]
  width: number
  height: number
  size: number
}
export type CardPage = { lines: CardLine[]; height: number }
type Measure = (text: string, size: number, bold: boolean) => number
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

export function parseCardBlock(text: string) {
  const kind: CardLine['kind'] = /^#{1,6}\s/.test(text)
    ? 'heading'
    : /^>\s?/.test(text)
      ? 'quote'
      : /^[-*]\s/.test(text)
        ? 'list'
        : /^---+$/.test(text)
          ? 'rule'
          : 'body'
  const clean = kind === 'rule' ? '' : text.replace(/^(?:#{1,6}\s|>\s?|[-*]\s)/, '')
  const runs = clean
    .split(/(\*\*.+?\*\*)/g)
    .filter(Boolean)
    .map((part) => {
      const bold = part.startsWith('**') && part.endsWith('**') && part.length > 4
      return { text: bold ? part.slice(2, -2) : part, bold: bold || kind === 'heading' }
    })
  return { kind, runs }
}

function wrap(block: ReturnType<typeof parseCardBlock>, card: TextCard, measure: Measure) {
  const { kind } = block
  const size = kind === 'heading' ? Math.round(card.size * 1.35) : card.size
  const height = Math.ceil(size * card.line)
  const maxWidth = cardWidth - 2 * card.margin - (kind === 'list' || kind === 'quote' ? 24 : 0)
  const lines: CardLine[] = []
  let runs: Run[] = []
  let width = 0
  function finish() {
    lines.push({ kind, size, height, runs, width })
    runs = []
    width = 0
  }
  for (const run of block.runs) {
    // Keep words together, splitting long URLs only at grapheme boundaries.
    for (const token of run.text.match(/[a-zA-Z0-9_./:@%?=&~-]+|[^a-zA-Z0-9_./:@%?=&~-]+/gu) ?? []) {
      if (width && /^[a-zA-Z0-9]/.test(token) && token.length <= 100) {
        const w = measure(token, size, run.bold)
        if (w <= maxWidth && width + w > maxWidth) finish()
      }
      for (const { segment } of graphemes.segment(token)) {
        const w = measure(segment, size, run.bold)
        if (width && width + w > maxWidth) finish()
        if (runs.at(-1)?.bold === run.bold) runs[runs.length - 1].text += segment
        else runs.push({ text: segment, bold: run.bold })
        width += w
      }
    }
  }
  finish()
  return lines
}

export function layoutCard(card: TextCard, measure: Measure): CardPage[] {
  const fixed = Math.round(cardWidth * cardRatios[card.ratio])
  const padding = 2 * card.margin + 54
  const available = (fixed || 1600) - padding
  const pages: CardPage[] = []
  let page: CardLine[] = []
  let used = 0
  function flush() {
    pages.push({ lines: page, height: fixed || Math.max(320, padding + used) })
    used = 0
    page = []
  }
  const blocks = card.text.split(/\r?\n/).map(parseCardBlock)
  if (card.title) blocks.unshift(parseCardBlock('# ' + card.title))
  for (const block of blocks) {
    const lines = wrap(block, card, measure)
    const h = lines[0].height
    const total = h * lines.length
    if (page.length && total <= available && used + total > available) flush()
    let index = 0
    while (index < lines.length) {
      if (page.length && used + h > available) flush()
      const capacity = Math.max(1, Math.floor((available - used) / h))
      let end = Math.min(lines.length, index + capacity)
      if (end < lines.length) {
        for (let i = end; i > index + capacity / 2; i--) {
          if (/[。！？.!?]\s*$/.test(lines[i - 1].runs.at(-1)?.text ?? '')) {
            end = i
            break
          }
        }
      }
      page.push(...lines.slice(index, end))
      used += (end - index) * h
      index = end
      if (index < lines.length) flush()
    }
  }
  flush()
  return pages
}
