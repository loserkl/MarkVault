import React, { useLayoutEffect, useRef } from 'react'
import { Loader2 } from 'lucide-react'
import { Tooltip } from './Tooltip'

export type ButtonVariant = 'primary' | 'secondary' | 'plain' | 'danger' | 'destructive' | 'link'
export type ButtonSize = 'xs' | 'sm' | 'md' | 'lg'

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: ButtonSize
  loading?: boolean
  icon?: React.ReactNode
  pressed?: boolean
  shortcut?: string
}

const variants: Record<ButtonVariant, string> = {
  primary: 'bg-ink hover:bg-ink-hover text-on-ink mv-btn-primary',
  secondary: 'bg-transparent hover:bg-subtle text-primary border border-separator-strong',
  plain: 'bg-transparent hover:bg-subtle text-secondary hover:text-primary',
  danger: 'bg-transparent text-danger hover:bg-danger-soft',
  destructive: 'bg-danger hover:bg-danger-hover text-on-danger',
  link: 'text-accent hover:underline underline-offset-2'
}
const sizes: Record<ButtonSize, string> = {
  xs: 'h-6 px-2 text-caption gap-1',
  sm: 'h-7 px-2.5 text-footnote gap-1.5',
  md: 'h-8 px-3.5 text-body gap-2',
  lg: 'h-9 px-5 text-body font-semibold gap-2'
}
const iconSizes: Record<ButtonSize, number> = { xs: 12, sm: 14, md: 16, lg: 16 }

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = 'secondary',
    size = 'sm',
    loading,
    icon,
    pressed,
    disabled,
    className = '',
    children,
    type = 'button',
    style,
    title,
    shortcut,
    ...rest
  },
  ref
) {
  const buttonRef = useRef<HTMLButtonElement>(null)
  const initialWidth = useRef(0)
  useLayoutEffect(() => {
    if (loading === false && buttonRef.current) initialWidth.current = buttonRef.current.offsetWidth
  }, [loading, children, size, icon])
  const spinner = (
    <Loader2 size={iconSizes[size]} className="animate-spin shrink-0" strokeWidth={1.75} aria-hidden="true" />
  )
  const button = (
    <button
      {...rest}
      ref={(node) => {
        buttonRef.current = node
        if (typeof ref === 'function') ref(node)
        else if (ref) ref.current = node
      }}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      aria-pressed={pressed ?? rest['aria-pressed']}
      data-size={size}
      style={{ ...style, ...(loading && initialWidth.current ? { minWidth: initialWidth.current } : {}) }}
      className={`mv-button relative inline-flex items-center justify-center font-medium rounded-md select-none shrink-0 ${
        variant === 'link' ? 'text-footnote' : sizes[size]
      } ${pressed ? 'bg-accent-soft text-accent' : variants[variant]} ${className}`}
    >
      {icon && <span className="mv-button-icon inline-flex shrink-0">{loading ? spinner : icon}</span>}
      {loading && !icon ? (
        <>
          <span className="opacity-0">{children}</span>
          <span className="absolute inset-0 flex items-center justify-center">{spinner}</span>
        </>
      ) : (
        children
      )}
    </button>
  )
  return title ? (
    <Tooltip label={title} shortcut={shortcut}>
      {button}
    </Tooltip>
  ) : (
    button
  )
})
