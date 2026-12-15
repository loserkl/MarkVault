// 空列表共用占位布局，标题、原因和操作由业务页面提供。
import React from 'react'

interface EmptyStateProps {
  icon: React.ReactNode
  title: string
  description?: string
  actions?: React.ReactNode
  compact?: boolean
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  icon,
  title,
  description,
  actions,
  compact = false
}) => (
  <div
    className={`h-full w-full flex flex-col items-center justify-center text-center select-none ${
      compact ? 'p-6 gap-2.5' : 'p-8 gap-3.5'
    }`}
  >
    <div
      className={`inline-flex items-center justify-center bg-subtle border border-separator text-secondary shadow-xs ${
        compact
          ? 'w-10 h-10 rounded-lg [&_svg]:w-[18px] [&_svg]:h-[18px]'
          : 'w-12 h-12 rounded-xl [&_svg]:w-5 [&_svg]:h-5'
      }`}
    >
      {icon}
    </div>
    <div className="space-y-1 max-w-sm">
      <div className="text-callout font-semibold tracking-[-0.01em] text-primary">
        {title}
      </div>
      {description && (
        <p className="text-footnote text-tertiary leading-relaxed [text-wrap:balance]">{description}</p>
      )}
    </div>
    {actions && <div className="pt-1 flex flex-wrap items-center justify-center gap-2">{actions}</div>}
  </div>
)
