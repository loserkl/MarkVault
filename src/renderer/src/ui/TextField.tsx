import React from 'react'

interface TextFieldProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string
  error?: string
}

export const TextField = React.forwardRef<HTMLInputElement, TextFieldProps>(
  ({ label, error, className = '', ...rest }, ref) => (
    <div className="space-y-1">
      {label && <label className="block text-footnote font-medium text-secondary">{label}</label>}
      <input
        ref={ref}
        className={`w-full h-8 px-3 rounded-md text-body bg-window text-primary placeholder:text-tertiary border ${
          error ? 'border-danger focus:ring-danger/30' : 'border-separator-strong focus:border-accent focus:ring-accent/25'
        } focus:outline-none focus:ring-2 transition-colors select-text disabled:opacity-50 ${className}`}
        {...rest}
      />
      {error && <p className="text-caption text-danger">{error}</p>}
    </div>
  )
)
TextField.displayName = 'TextField'

interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  label?: string
}

export const Select: React.FC<SelectProps> = ({ label, className = '', children, ...rest }) => (
  <div className="space-y-1">
    {label && <label className="block text-footnote font-medium text-secondary">{label}</label>}
    <select
      className={`w-full h-8 px-2 rounded-md text-body bg-window text-primary border border-separator-strong focus:border-accent focus:ring-2 focus:ring-accent/25 focus:outline-none transition-colors disabled:opacity-50 ${className}`}
      {...rest}
    >
      {children}
    </select>
  </div>
)
