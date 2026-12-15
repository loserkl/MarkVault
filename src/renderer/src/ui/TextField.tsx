// 输入框通过描述关联错误和提示，选择框沿用选项式接口。
import React, { useMemo } from 'react'
import { DropdownSelect, type DropdownOption } from './DropdownSelect'

const fieldBaseClass = 'mv-field rounded-md bg-window text-primary placeholder:text-tertiary border focus:outline-none focus:ring-[3px] select-text disabled:opacity-40 disabled:pointer-events-none'

interface TextFieldProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string
  hint?: string
  error?: string
  controlSize?: 'sm' | 'md'
}

export const TextField = React.forwardRef<HTMLInputElement, TextFieldProps>(function TextField({ label, hint, error, controlSize = 'md', className = '', id, ...rest }, ref) {
  const generatedId = React.useId()
  const inputId = id ?? generatedId
  const hasWidth = /(?:^|\s)(?:!?w-\S+|flex-1|flex-auto)(?=\s|$)/.test(className)
  const hasHeight = /(?:^|\s)!?h-\S+/.test(className)
  const hasPx = /(?:^|\s)px-\S+/.test(className) || (/(?:^|\s)pl-\S+/.test(className) && /(?:^|\s)pr-\S+/.test(className))
  const hasTextSize = /\btext-(?:micro|caption|footnote|body|callout|headline|title|display|doc-title)\b/.test(className)
  const hasBorderColor =
    /(?:^|\s)border-(?:danger|accent|warning|success|separator|separator-strong|transparent|\[)\S*/.test(className)
  const widthClass = hasWidth ? 'min-w-0' : 'w-full min-w-0'
  const heightClass = hasHeight ? '' : controlSize === 'sm' ? 'h-7' : 'h-8'
  const padClass = hasPx ? '' : controlSize === 'sm' ? 'px-2.5' : 'px-3'
  const textClass = hasTextSize ? '' : controlSize === 'sm' ? 'text-footnote' : 'text-body'
  const borderClass = hasBorderColor
    ? ''
    : error
      ? 'border-danger focus:border-danger focus:ring-danger/20'
      : 'border-separator-strong/90 focus:border-accent focus:ring-accent/15'
  const field = <input {...rest} id={inputId} ref={ref} aria-invalid={error ? true : rest['aria-invalid']}
    aria-describedby={error || hint ? `${inputId}-hint` : rest['aria-describedby']}
    className={`${fieldBaseClass} ${widthClass} ${heightClass} ${padClass} ${textClass} ${borderClass} ${className}`}/>
  if (!label && !hint && !error) return field
  return <div className="space-y-1 min-w-0">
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

// 将原生 option 转为共享下拉控件的选项。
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

  const dropdown = (
    <DropdownSelect
      ariaLabel={ariaLabel ?? label ?? title}
      title={title}
      value={String(value ?? options[0]?.value ?? '')}
      options={options}
      disabled={disabled}
      variant="field"
      size={controlSize}
      className={className}
      onChange={(nextVal) => onChange?.({ target: { value: nextVal } })}
    />
  )

  if (!label) {
    return dropdown
  }

  return (
    <div className="space-y-1 min-w-0">
      <label className="block text-footnote font-medium text-secondary">{label}</label>
      {dropdown}
    </div>
  )
}
