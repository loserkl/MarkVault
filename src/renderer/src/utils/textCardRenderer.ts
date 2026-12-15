import { cardFonts, cardGradients, cardTemplates, cardWidth, type TextCard } from '@shared/textCardTemplates'
import { layoutCard, type CardPage } from '@shared/textCardLayout'

function font(card: TextCard, size: number, bold = false) {
  return (bold ? '700 ' : '400 ') + size + 'px ' + cardFonts[card.font]
}
export function measureCard(card: TextCard) {
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')!
  const widths = new Map<string, number>()
  try {
    return layoutCard(card, (text, size, bold) => {
      const key = size + ':' + bold + text
      let width = widths.get(key)
      if (width === undefined) {
        ctx.font = font(card, size, bold)
        width = ctx.measureText(text).width
        widths.set(key, width)
      }
      return width
    })
  } finally {
    canvas.width = canvas.height = 0
  }
}

export function drawCard(
  canvas: HTMLCanvasElement,
  card: TextCard,
  pages: CardPage[],
  index: number,
  scale: number
) {
  const page = pages[index]
  const { height: h } = page
  const w = cardWidth
  const m = card.margin
  const theme = cardTemplates[card.template]
  const gradient = cardGradients[card.gradient]
  const ink = gradient ? cardTemplates[card.gradient < 6 ? 0 : 3].ink : theme.ink
  const accent = gradient ? ink : theme.accent
  canvas.width = Math.round(w * scale)
  canvas.height = Math.round(h * scale)
  const c = canvas.getContext('2d')!
  c.scale(scale, scale)
  c.beginPath()
  c.roundRect(0, 0, w, h, card.radius)
  c.clip()
  c.fillStyle = theme.paper
  if (gradient) {
    const bg = c.createLinearGradient(0, 0, w, h)
    bg.addColorStop(0, gradient[1])
    bg.addColorStop(1, gradient[2])
    c.fillStyle = bg
  }
  c.fillRect(0, 0, w, h)
  c.fillStyle = accent
  c.font = font(card, 16, true)
  if (theme.motif === 'glass') {
    c.globalAlpha = 0.34
    c.fillStyle = theme.paper
    c.beginPath()
    c.roundRect(14, 14, w - 28, h - 28, 24)
    c.fill()
    c.globalAlpha = 1
  } else if (theme.motif === 'grid') {
    c.fillRect(m, m / 2, w - 2 * m, 4)
    c.fillRect(m, h - m - 36, 28, 6)
  } else if (theme.motif === 'terminal') {
    for (let i = 0; i < 3; i++) {
      c.beginPath()
      c.arc(m + i * 16, m / 2, 4, 0, Math.PI * 2)
      c.fill()
    }
  } else if (theme.motif === 'star') c.fillText('✦  ·  ✧', w - m - 48, m / 2 + 6)
  else if (theme.motif === 'seal') c.fillRect(m, m / 2, 18, 4)
  let y = m + 8
  c.textBaseline = 'middle'
  for (const line of page.lines) {
    const mid = y + line.height / 2
    const inset = line.kind === 'quote' || line.kind === 'list' ? 24 : 0
    let x = card.center ? (w - line.width + inset) / 2 : m + inset
    c.fillStyle = accent
    if (theme.motif === 'ruled' || line.kind === 'rule') {
      c.globalAlpha = line.kind === 'rule' ? 0.7 : 0.22
      c.fillRect(m, line.kind === 'rule' ? mid : y + line.height, w - 2 * m, 1)
      c.globalAlpha = 1
    }
    if (line.kind === 'quote') c.fillRect(x - 18, y, 3, line.height)
    if (line.kind === 'list') {
      c.beginPath()
      c.arc(x - 14, mid, 3, 0, Math.PI * 2)
      c.fill()
    }
    c.fillStyle = line.kind === 'quote' ? accent : ink
    for (const run of line.runs) {
      c.font = font(card, line.size, run.bold)
      c.fillText(run.text, x, mid, Math.max(1, w - m - x))
      x += c.measureText(run.text).width
    }
    y += line.height
  }
  c.fillStyle = ink
  c.globalAlpha = 0.78
  c.font = font(card, 14, true)
  c.fillText(card.footer, m, h - m - 12, w - 2 * m)
  c.font = font(card, 12)
  c.fillText(card.watermark, m, h - m + 10, 180)
  c.textAlign = 'right'
  c.fillText(
    [
      card.date && new Date().toLocaleDateString(),
      card.count && Array.from(card.text).length + ' 字',
      pages.length > 1 && index + 1 + ' / ' + pages.length
    ]
      .filter(Boolean)
      .join('  ·  '),
    w - m,
    h - m + 10,
    w - 2 * m - 190
  )
}
