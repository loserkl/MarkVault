// 加载时保留按钮原宽度，避免工具栏因文字换成进度图标而抖动。
import React, { useRef } from 'react'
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
  tooltipSide?: 'top' | 'bottom' | 'right'
}

const variants: Record<ButtonVariant, string> = {
  primary: 'bg-ink hover:bg-ink-hover text-on-ink mv-btn-primary',
  secondary: 'bg-elevated text-primary border border-separator-strong/90 hover:border-separator-strong mv-btn-secondary',
  plain: 'bg-transparent hover:bg-subtle text-secondary hover:text-primary',
  danger: 'bg-transparent text-danger hover:bg-danger-soft',
  destructive: 'bg-danger hover:bg-danger-hover text-on-danger mv-btn-destructive',
  link: 'text-accent hover:underline underline-offset-2'
}
const sizes: Record<ButtonSize, string> = {
  xs: 'h-6 px-2 text-caption gap-1',
  sm: 'h-7 px-2.5 text-footnote gap-1.5',
  md: 'h-8 px-3 text-footnote gap-1.5',
  lg: 'h-8 px-4 text-body font-medium gap-1.5'
}
const iconSizes: Record<ButtonSize, number> = { xs: 12, sm: 14, md: 14, lg: 15 }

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
    tooltipSide,
    ...rest
  },
  ref
) {
  const buttonRef = useRef<HTMLButtonElement>(null)
  const initialWidth = useRef(0)
  const { onClick, onMouseDown, ...buttonRest } = rest
  const spinner = (
    <Loader2 size={iconSizes[size]} className="animate-spin shrink-0" strokeWidth={1.75} aria-hidden="true" />
  )
  const hasPos = /\b(?:absolute|fixed|sticky)\b/.test(className)
  const hasJustify = /\bjustify-/.test(className)
  const hasPx = /\bpx-/.test(className)
  const hasH = /\bh-/.test(className)
  const hasRounded = /\brounded(?:-\S+)?\b/.test(className)
  const hasWhitespace = /(?:^|\s)whitespace-\S+/.test(className)
  const hasShrinkOrFlex = /(?:^|\s)(?:shrink(?:-\S+)?|flex-1|flex-auto)(?=\s|$)/.test(className)
  const hasTextSize = /\btext-(?:micro|caption|footnote|body|callout|headline|title|display|doc-title)\b/.test(className)
  const hasBg = /(?:^|\s)bg-\S+/.test(className)
  const hasHoverBg = /(?:^|\s)hover:bg-\S+/.test(className)
  const hasTextColor =
    /(?:^|\s)text-(?!(?:micro|caption|footnote|body|callout|headline|title|display|doc-title|left|right|center|justify|start|end|wrap|nowrap|ellipsis|clip)(?:\s|$))\S+/.test(
      className
    )
  const hasHoverTextColor = /(?:^|\s)hover:text-\S+/.test(className)
  const hasBorderColor =
    /(?:^|\s)border-(?:transparent|current|separator|separator-strong|accent|danger|warning|success|important|ink|window|subtle|elevated|popover|hairline|\[)\S*/.test(
      className
    )
  let resolvedSize = sizes[size]
  if (hasPx) {
    resolvedSize = resolvedSize.replace(/\bpx-\S+\s*/g, '')
  }
  if (hasH) {
    resolvedSize = resolvedSize.replace(/\bh-\S+\s*/g, '')
  }
  if (hasTextSize) {
    resolvedSize = resolvedSize.replace(/\btext-(?:micro|caption|footnote|body|callout|headline|title|display|doc-title)\b\s*/g, '')
  }
  const sizeClass = variant === 'link' ? (hasTextSize ? '' : 'text-footnote') : resolvedSize.trim()
  let appearanceClass = pressed
    ? variant === 'secondary'
      ? 'bg-accent-soft hover:bg-accent/15 text-accent border border-accent/35'
      : 'bg-accent-soft hover:bg-accent/15 text-accent'
    : variants[variant]
  if (hasBg) {
    appearanceClass = appearanceClass.replace(/(?:^|\s)bg-\S+/g, '')
  }
  if (hasHoverBg) {
    appearanceClass = appearanceClass.replace(/(?:^|\s)hover:bg-\S+/g, '')
  }
  if (hasTextColor) {
    appearanceClass = appearanceClass.replace(/(?:^|\s)text-\S+/g, '')
  }
  if (hasHoverTextColor) {
    appearanceClass = appearanceClass.replace(/(?:^|\s)hover:text-\S+/g, '')
  }
  if (hasBorderColor) {
    appearanceClass = appearanceClass.replace(/(?:^|\s)border-(?:separator-strong|separator|accent\S*)/g, '')
  }
  appearanceClass = appearanceClass.trim()
  const button = (
    <button
      {...buttonRest}
      onMouseDown={(e) => {
        if (!loading && buttonRef.current) {
          initialWidth.current = buttonRef.current.offsetWidth
        }
        onMouseDown?.(e)
      }}
      onClick={(e) => {
        if (!loading && buttonRef.current) {
          initialWidth.current = buttonRef.current.offsetWidth
        }
        onClick?.(e)
      }}
      ref={(node) => {
        buttonRef.current = node
        if (typeof ref === 'function') {
          ref(node)
        } else if (ref) {
          ref.current = node
        }
      }}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      aria-pressed={pressed ?? rest['aria-pressed']}
      data-size={size}
      style={{ ...style, ...(loading && initialWidth.current ? { minWidth: initialWidth.current } : {}) }}
      className={`mv-button ${hasPos ? '' : 'relative'} inline-flex items-center ${
        hasJustify ? '' : 'justify-center'
      } ${!hasWhitespace && variant !== 'link' ? 'whitespace-nowrap' : ''} font-medium ${
        hasRounded ? '' : size === 'xs' ? 'rounded-sm' : 'rounded-md'
      } select-none ${
        hasShrinkOrFlex ? '' : 'shrink-0'
      } ${sizeClass} ${appearanceClass} ${className}`}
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
    <Tooltip label={title} shortcut={shortcut} side={tooltipSide}>
      {button}
    </Tooltip>
  ) : (
    button
  )
})
