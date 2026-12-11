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
      className={`mv-field w-full min-h-16 px-3 py-2 rounded-md text-body bg-window text-primary placeholder:text-tertiary border border-separator-strong focus:border-accent focus:outline-none focus:ring-[3px] focus:ring-accent/20 select-text disabled:opacity-40 disabled:pointer-events-none ${
        autoGrow ? 'resize-none max-h-32 overflow-y-auto' : ''
      } ${className}`}
    />
  )
})

export const SearchField = React.forwardRef<
  HTMLInputElement,
  Omit<React.ComponentProps<typeof TextField>, 'value' | 'onChange'> & {
    value: string
    onValueChange: (value: string) => void
    shortcut?: string
  }
>(function SearchField({ value, onValueChange, shortcut, ...props }, forwardedRef) {
  const inputRef = useRef<HTMLInputElement>(null)
  return (
    <div className="relative flex items-center min-w-0">
      <Icon as={Search} size="sm" className="absolute left-2.5 text-tertiary pointer-events-none" />
      <TextField
        {...props}
        ref={(node) => {
          inputRef.current = node
          if (typeof forwardedRef === 'function') forwardedRef(node)
          else if (forwardedRef) forwardedRef.current = node
        }}
        value={value}
        onChange={(event) => onValueChange(event.target.value)}
        className={`pl-8 pr-8 ${props.className ?? ''}`}
        onKeyDown={(event) => {
          props.onKeyDown?.(event)
          if (!event.defaultPrevented && event.key === 'Escape' && value && !event.nativeEvent.isComposing) {
            event.preventDefault()
            event.stopPropagation()
            onValueChange('')
          }
        }}
      />
      <div className="absolute right-1 flex items-center">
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
  const percentage = Math.max(
    0,
    Math.min(100, ((Number(value ?? min) - Number(min)) / Math.max(1, Number(max) - Number(min))) * 100)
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
