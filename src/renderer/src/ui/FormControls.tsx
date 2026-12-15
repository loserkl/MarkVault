// 文本、搜索、复选框和滑块统一样式并保留原生事件。
import React, { useLayoutEffect, useRef } from 'react'
import { Search, X } from 'lucide-react'
import { Icon } from './Icon'
import { IconButton } from './IconButton'
import { Kbd } from './Kbd'
import { TextField } from './TextField'

export const TextArea = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement> & { autoGrow?: boolean }
>(function TextArea({ autoGrow = false, className = '', value, ...props }, ref) {
  const element = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    if (!autoGrow || !element.current) return
    element.current.style.height = 'auto'
    element.current.style.height = `${element.current.scrollHeight + 2}px`
  }, [autoGrow, value])
  return (
    <textarea
      {...props}
      value={value}
      ref={(node) => {
        element.current = node
        if (typeof ref === 'function') ref(node)
        else if (ref) ref.current = node
      }}
      className={`mv-field w-full min-h-16 px-3 py-2 rounded-md text-body bg-window text-primary placeholder:text-tertiary border border-separator-strong/90 focus:border-accent focus:outline-none focus:ring-[3px] focus:ring-accent/15 select-text disabled:opacity-40 disabled:pointer-events-none ${
        autoGrow ? 'resize-none max-h-32 overflow-y-auto' : ''
      } ${className}`}
    />
  )
})

const SEARCH_WRAPPER_TOKEN_RE =
  /^(?:!?w-|min-w-|max-w-|flex$|flex-|grow|shrink|self-|m[trblxy]?-)/

export const SearchField = React.forwardRef<
  HTMLInputElement,
  Omit<React.ComponentProps<typeof TextField>, 'value' | 'onChange'> & {
    value: string
    onValueChange: (value: string) => void
    shortcut?: string
  }
>(function SearchField({ value, onValueChange, shortcut, label, hint, error, className = '', ...props }, forwardedRef) {
  const inputRef = useRef<HTMLInputElement>(null)
  const wrapperTokens: string[] = []
  const inputTokens: string[] = []
  for (const token of className.split(/\s+/).filter(Boolean)) {
    if (SEARCH_WRAPPER_TOKEN_RE.test(token)) wrapperTokens.push(token)
    else inputTokens.push(token)
  }
  const hasExplicitWidth = wrapperTokens.some((t) => /^(?:!?w-|flex-1|flex-auto)/.test(t))
  const rightPadClass = value ? 'pr-8' : shortcut ? 'pr-14' : 'pr-2.5'
  const fieldControl = (
    <div
      className={`relative flex items-center min-w-0 ${hasExplicitWidth ? '' : 'w-full'} ${wrapperTokens.join(' ')}`}
    >
      <Icon as={Search} size="sm" className="absolute left-2.5 text-tertiary pointer-events-none" />
      <TextField
        {...props}
        aria-invalid={error ? true : props['aria-invalid']}
        ref={(node) => {
          inputRef.current = node
          if (typeof forwardedRef === 'function') forwardedRef(node)
          else if (forwardedRef) forwardedRef.current = node
        }}
        value={value}
        onChange={(event) => onValueChange(event.target.value)}
        className={`w-full pl-8 ${rightPadClass} ${
          error ? 'border-danger focus:border-danger focus:ring-danger/20' : ''
        } ${inputTokens.join(' ')}`}
        onKeyDown={(event) => {
          props.onKeyDown?.(event)
          if (!event.defaultPrevented && event.key === 'Escape' && value && !event.nativeEvent.isComposing) {
            event.preventDefault()
            event.stopPropagation()
            onValueChange('')
          }
        }}
      />
      {(value || shortcut) && (
        <div className="absolute right-1.5 flex items-center">
          {value ? (
            <IconButton
              size="xs"
              label="清空搜索"
              onClick={() => {
                onValueChange('')
                inputRef.current?.focus()
              }}
            >
              <Icon as={X} size="sm" />
            </IconButton>
          ) : (
            shortcut && <Kbd keys={shortcut} />
          )}
        </div>
      )}
    </div>
  )
  if (!label && !hint && !error) return fieldControl
  return (
    <div className="space-y-1 min-w-0">
      {label && <label className="block text-footnote font-medium text-secondary">{label}</label>}
      {fieldControl}
      {(error || hint) && (
        <p className={`text-caption ${error ? 'text-danger' : 'text-tertiary'}`}>{error || hint}</p>
      )}
    </div>
  )
})

export const Checkbox = React.forwardRef<
  HTMLInputElement,
  Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'> & { indeterminate?: boolean; round?: boolean }
>(function Checkbox({ indeterminate = false, round = false, className = '', ...props }, ref) {
  const input = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => {
    if (input.current) input.current.indeterminate = indeterminate
  }, [indeterminate])
  return (
    <input
      {...props}
      ref={(node) => {
        input.current = node
        if (typeof ref === 'function') ref(node)
        else if (ref) ref.current = node
      }}
      type="checkbox"
      className={`mv-checkbox ${round ? 'rounded-full' : 'rounded-xs'} ${className}`}
    />
  )
})

export const Slider = React.forwardRef<
  HTMLInputElement,
  Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'>
>(function Slider({ min = 0, max = 100, value, style, className = '', ...props }, ref) {
  const span = Math.max(1e-6, Number(max) - Number(min))
  const percentage = Math.max(
    0,
    Math.min(100, ((Number(value ?? min) - Number(min)) / span) * 100)
  )
  return (
    <input
      {...props}
      type="range"
      min={min}
      max={max}
      value={value}
      ref={ref}
      className={`mv-slider ${className}`}
      style={{ ...style, '--mv-slider-value': `${percentage}%` } as React.CSSProperties}
    />
  )
})
