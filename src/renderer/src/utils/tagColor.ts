// 先使用有效的自定义色（非色板 Hex 映射到最接近色板色），无色旧标签按名称分配柔和稳定颜色（自动配色排除红/橙避免误像报错态）。
export const TAG_PALETTE = {
  slate: '#64748B',
  red: '#E5484D',
  orange: '#F76B15',
  amber: '#FFB224',
  green: '#30A46C',
  teal: '#12A594',
  blue: '#3E63DD',
  purple: '#8E4EC6'
} as const

const ALL_COLORS: readonly string[] = Object.values(TAG_PALETTE)
const AUTO_COLORS: readonly string[] = [
  TAG_PALETTE.slate,
  TAG_PALETTE.amber,
  TAG_PALETTE.green,
  TAG_PALETTE.teal,
  TAG_PALETTE.blue,
  TAG_PALETTE.purple
]

function parseHexRgb(hex: string): [number, number, number] | null {
  const m = /^#([0-9A-F]{6})$/i.exec(hex.trim())
  if (!m) return null
  const n = parseInt(m[1], 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

const PALETTE_RGB = ALL_COLORS.map((hex) => ({ hex, rgb: parseHexRgb(hex)! }))

function nearestPaletteColor(rgb: [number, number, number]): string {
  let best = TAG_PALETTE.slate as string
  let bestDist = Infinity
  for (const entry of PALETTE_RGB) {
    const rMean = (rgb[0] + entry.rgb[0]) / 2
    const dr = rgb[0] - entry.rgb[0]
    const dg = rgb[1] - entry.rgb[1]
    const db = rgb[2] - entry.rgb[2]
    const dist = (2 + rMean / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rMean) / 256) * db * db
    if (dist < bestDist) {
      bestDist = dist
      best = entry.hex
    }
  }
  return best
}

export function resolveTagColor(tag: { name: string; color?: string | null }): string {
  const explicit = tag.color?.trim().toUpperCase()
  if (explicit) {
    if (ALL_COLORS.includes(explicit)) return explicit
    const rgb = parseHexRgb(explicit)
    if (rgb) return nearestPaletteColor(rgb)
  }
  let hash = 0
  for (const character of tag.name.normalize('NFC')) {
    hash = (Math.imul(31, hash) + character.codePointAt(0)!) >>> 0
  }
  return AUTO_COLORS[hash % AUTO_COLORS.length]
}
