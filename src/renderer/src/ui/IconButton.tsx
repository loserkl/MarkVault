import React from 'react'
import { Tooltip } from './Tooltip'

interface IconButtonProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'title'> {
  label: string
  shortcut?: string
  active?: boolean
  danger?: boolean
  tooltipSide?: 'top' | 'bottom' | 'right'
}

export const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(
  (
    {
      label,
      shortcut,
      active = false,
      danger = false,
      tooltipSide = 'bottom',
      className = '',
      type = 'button',
      children,
      ...rest
    },
    ref
  ) => {
    const stateCls = active
      ? 'bg-accent-soft text-accent ring-1 ring-accent/20'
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
          className={`mv-keyboard-focus w-7 h-7 inline-flex items-center justify-center rounded-md transition-all duration-150 active:scale-[0.91] focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 disabled:opacity-40 disabled:pointer-events-none shrink-0 ${stateCls} ${className}`}
          {...rest}
        >
          {children}
        </button>
      </Tooltip>
    )
  }
)

IconButton.displayName = 'IconButton'
