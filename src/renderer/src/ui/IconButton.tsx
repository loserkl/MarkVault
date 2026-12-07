import React from 'react'
import { Tooltip } from './Tooltip'

export interface IconButtonProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'title'> {
  label: string
  shortcut?: string
  active?: boolean
  danger?: boolean
  size?: 'xs' | 'sm' | 'md'
  tooltipSide?: 'top' | 'bottom' | 'right'
}

const sizes = { xs: 'w-6 h-6', sm: 'w-7 h-7', md: 'w-8 h-8' }

export const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  {
    label,
    shortcut,
    active,
    danger = false,
    size = 'sm',
    tooltipSide = 'bottom',
    className = '',
    type = 'button',
    children,
    ...rest
  },
  ref
) {
  const stateClass = active
    ? 'bg-accent-soft text-accent'
    : danger
    ? 'text-secondary hover:bg-danger-soft hover:text-danger'
    : 'text-secondary hover:bg-subtle hover:text-primary'
  return (
    <Tooltip label={label} shortcut={shortcut} side={tooltipSide}>
      <button
        ref={ref}
        type={type}
        aria-label={label}
        data-active={active || undefined}
        aria-pressed={active ?? rest['aria-pressed']}
        data-size={size}
        className={`mv-icon-button inline-flex items-center justify-center rounded-md shrink-0 ${sizes[size]} ${stateClass} ${className}`}
        {...rest}
      >
        {children}
      </button>
    </Tooltip>
  )
})
