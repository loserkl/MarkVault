import React from 'react'
import { Tooltip } from './Tooltip'

export interface IconButtonProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'title'> {
  label: string
  shortcut?: string
  active?: boolean
  primary?: boolean
  danger?: boolean
  size?: 'xs' | 'sm' | 'md'
  tooltipSide?: 'top' | 'bottom' | 'right'
  /** Use lightweight native title attribute instead of mounting a stateful Tooltip portal (ideal for high-volume list rows) */
  nativeTooltip?: boolean
}

const sizes = { xs: 'w-6 h-6', sm: 'w-7 h-7', md: 'w-8 h-8' }

export const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  {
    label,
    shortcut,
    active,
    primary = false,
    danger = false,
    size = 'sm',
    tooltipSide = 'bottom',
    nativeTooltip = false,
    className = '',
    type = 'button',
    children,
    ...rest
  },
  ref
) {
  const stateClass = primary
    ? 'bg-ink text-on-ink hover:bg-ink-hover mv-btn-primary'
    : active
    ? 'bg-accent-soft text-accent'
    : danger
    ? 'text-secondary hover:bg-danger-soft hover:text-danger'
    : 'text-secondary hover:bg-subtle-hover hover:text-primary'
  const hasW = /(?:^|\s)!?w-\S+/.test(className)
  const hasH = /(?:^|\s)!?h-\S+/.test(className)
  let resolvedSize = sizes[size]
  if (hasW) resolvedSize = resolvedSize.replace(/\bw-\S+\s*/g, '')
  if (hasH) resolvedSize = resolvedSize.replace(/\bh-\S+\s*/g, '')
  const button = (
    <button
      ref={ref}
      type={type}
      title={nativeTooltip ? label : undefined}
      aria-label={label}
      data-active={active || undefined}
      aria-pressed={active ?? rest['aria-pressed']}
      data-size={size}
      className={`mv-icon-button inline-flex items-center justify-center ${
        size === 'xs' ? 'rounded-sm' : 'rounded-md'
      } shrink-0 select-none ${resolvedSize.trim()} ${stateClass} ${className}`}
      {...rest}
    >
      {children}
    </button>
  )
  if (nativeTooltip) {
    return button
  }
  return (
    <Tooltip label={label} shortcut={shortcut} side={tooltipSide}>
      {button}
    </Tooltip>
  )
})
