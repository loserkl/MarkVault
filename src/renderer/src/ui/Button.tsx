import React from 'react'
import { Loader2 } from 'lucide-react'

export type ButtonVariant = 'primary' | 'secondary' | 'plain' | 'destructive'
export type ButtonSize = 'sm' | 'md'

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: ButtonSize
  loading?: boolean
  icon?: React.ReactNode
}

const variantClasses: Record<ButtonVariant, string> = {
  primary: 'bg-ink hover:bg-ink-hover text-on-ink mv-btn-primary',
  secondary:
    'bg-transparent hover:bg-subtle text-primary border border-separator-strong/90 transition-colors',
  plain: 'bg-transparent hover:bg-subtle text-secondary hover:text-primary',
  destructive:
    'bg-danger hover:bg-danger-hover text-white shadow-sm [background-image:linear-gradient(180deg,rgba(255,255,255,0.12)_0%,rgba(255,255,255,0)_100%)]'
}

const sizeClasses: Record<ButtonSize, string> = {
  sm: 'h-7 px-3 text-footnote gap-1.5 rounded-lg',
  md: 'h-8 px-4 text-body gap-2 rounded-lg'
}

export const Button: React.FC<ButtonProps> = ({
  variant = 'secondary',
  size = 'md',
  loading = false,
  icon,
  disabled,
  className = '',
  children,
  type = 'button',
  ...rest
}) => {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={`inline-flex items-center justify-center font-medium transition-all duration-150 active:scale-[0.97] focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 disabled:opacity-45 disabled:pointer-events-none select-none shrink-0 ${variantClasses[variant]} ${sizeClasses[size]} ${className}`}
      {...rest}
    >
      {loading ? <Loader2 className="w-4 h-4 animate-spin shrink-0" strokeWidth={1.75} /> : icon}
      {children}
    </button>
  )
}
