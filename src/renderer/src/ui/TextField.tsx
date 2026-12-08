import React, { useMemo } from 'react'
import { DropdownSelect, type DropdownOption } from './DropdownSelect'

const fieldBaseClass = 'mv-field w-full rounded-md text-body bg-window text-primary placeholder:text-tertiary border focus:outline-none focus:ring-[3px] select-text disabled:opacity-40 disabled:pointer-events-none'

interface TextFieldProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string
  hint?: string
  error?: string
  controlSize?: 'sm' | 'md'
}

export const TextField = React.forwardRef<HTMLInputElement, TextFieldProps>(function TextField({ label, hint, error, controlSize = 'md', className = '', id, ...rest }, ref) {
  const generatedId = React.useId()
  const inputId = id ?? generatedId
  const field = <input {...rest} id={inputId} ref={ref} aria-invalid={error ? true : rest['aria-invalid']}
    aria-describedby={error || hint ? `${inputId}-hint` : rest['aria-describedby']}
    className={`${fieldBaseClass} ${controlSize === 'sm' ? 'h-7 px-2.5 text-footnote' : 'h-8 px-3'} ${error ? 'border-danger focus:border-danger focus:ring-danger/20' : 'border-separator-strong focus:border-accent focus:ring-accent/20'} ${className}`}/>
  if (!label && !hint && !error) return field
  return <div className="space-y-1">
    {label && <label htmlFor={inputId} className="block text-footnote font-medium text-secondary">{label}</label>}
    {field}
    {(error || hint) && <p id={`${inputId}-hint`} className={`text-caption ${error ? 'text-danger' : 'text-tertiary'}`}>{error || hint}</p>}
  </div>
})

interface SelectProps {
  ariaLabel?: string
  controlSize?: 'sm' | 'md'
  title?: string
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
  ariaLabel,
  controlSize = 'md',
  title,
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
        const optVal = String(child.props.value ?? child.props.children ?? '')
        const optLabel =
          React.Children.toArray(child.props.children).map((part) => typeof part === 'string' || typeof part === 'number' ? String(part) : '').join('') || optVal
        out.push({ value: optVal, label: optLabel })
      }
    })
    return out
  }, [children])

  return (
    <div className="space-y-1">
      {label && <label className="block text-footnote font-medium text-secondary">{label}</label>}
      <DropdownSelect
        ariaLabel={ariaLabel ?? label ?? title}
        value={String(value ?? options[0]?.value ?? '')}
        options={options}
        disabled={disabled}
        variant="field"
        size={controlSize}
        className={className}
        onChange={(nextVal) => onChange?.({ target: { value: nextVal } })}
      />
    </div>
  )
}
