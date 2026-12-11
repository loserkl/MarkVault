// 按共享尺寸渲染 Lucide 图标，语义由外层控件提供。
import type { LucideIcon, LucideProps } from 'lucide-react'

const sizes = { xs: 12, sm: 14, md: 16, lg: 20 } as const

interface IconProps extends Omit<LucideProps, 'size' | 'strokeWidth'> {
  as: LucideIcon
  size?: keyof typeof sizes
  checkmark?: boolean
}

export function Icon({ as: Glyph, size = 'md', checkmark = false, ...props }: IconProps) {
  return (
    <Glyph
      size={sizes[size]}
      strokeWidth={size === 'xs' || checkmark ? 2 : 1.75}
      aria-hidden="true"
      {...props}
    />
  )
}
