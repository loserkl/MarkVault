// 先使用有效的自定义色，旧标签按名称分配稳定颜色。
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

const colors: readonly string[] = Object.values(TAG_PALETTE)

export function resolveTagColor(tag: { name: string; color?: string | null }): string {
  const explicit = tag.color?.toUpperCase()
  if (explicit && colors.includes(explicit)) return explicit
  let hash = 0
  for (const character of tag.name.normalize('NFC')) {
    hash = (Math.imul(31, hash) + character.codePointAt(0)!) >>> 0
  }
  return colors[hash % colors.length]
}
