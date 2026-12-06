import React, { useMemo } from 'react'
import { DropdownSelect, type DropdownOption } from './DropdownSelect'

interface TextFieldProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string
  hint?: string
  error?: string
}

export const TextField = React.forwardRef<HTMLInputElement, TextFieldProps>(
  ({ label, hint, error, className = '', ...rest }, ref) => (
    <div className="space-y-1">
      {label && <label className="block text-footnote font-medium text-secondary">{label}</label>}
      <input
        ref={ref}
        className={`w-full h-[34px] px-3 py-1.5 rounded-md text-body bg-window text-primary placeholder:text-tertiary border mv-sheen ${
          error
            ? 'border-danger focus:ring-danger/25'
            : 'border-separator-strong hover:border-separator-strong focus:border-accent focus:ring-accent/20'
        } focus:outline-none focus:ring-[3px] transition-all duration-150 select-text disabled:opacity-50 ${className}`}
        {...rest}
      />
      {error ? (
        <p className="text-caption text-danger">{error}</p>
      ) : (
        hint && <p className="text-caption text-tertiary">{hint}</p>
      )}
    </div>
  )
)
TextField.displayName = 'TextField'

interface SelectProps {
  label?: string
  value?: string | number | readonly string[]
  disabled?: boolean
  className?: string
  onChange?: (e: { target: { value: string } }) => void
  children?: React.ReactNode
}

/**
 * Tactile Apple frosted-glass Select (replaces native OS <select> everywhere).
 */
export const Select: React.FC<SelectProps> = ({
  label,
  value,
  disabled,
  className = '',
  onChange,
  children
}) => {
  const options = useMemo<DropdownOption[]>(() => {
    const out: DropdownOption[] = []
    React.Children.forEach(children, (child) => {
      if (!React.isValidElement<{ value?: string | number; children?: React.ReactNode }>(child)) {
        return
      }
      if (child.type === 'option') {
        const optVal = String(child.props.value ?? '')
        const optLabel =
          typeof child.props.children === 'string' || typeof child.props.children === 'number'
            ? String(child.props.children)
            : optVal
        out.push({ value: optVal, label: optLabel })
      }
    })
    return out
  }, [children])

  return (
    <div className="space-y-1">
      {label && <label className="block text-footnote font-medium text-secondary">{label}</label>}
      <DropdownSelect
        value={String(value ?? '')}
        options={options}
        disabled={disabled}
        variant="field"
        size="md"
        className={className}
        onChange={(nextVal) => onChange?.({ target: { value: nextVal } })}
      />
    </div>
  )
}
