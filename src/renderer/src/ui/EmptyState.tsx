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
      className={`inline-flex items-center justify-center bg-subtle border border-separator/80 text-tertiary ${
        compact ? 'w-11 h-11 rounded-xl' : 'w-14 h-14 rounded-2xl'
      }`}
    >
      {icon}
    </div>
    <div className="space-y-1 max-w-xs">
      <div className={compact ? 'text-body font-medium text-primary' : 'text-headline text-primary'}>
        {title}
      </div>
      {description && (
        <p className="text-footnote text-secondary leading-relaxed">{description}</p>
      )}
    </div>
    {actions && <div className="pt-1 flex items-center justify-center gap-2">{actions}</div>}
  </div>
)
