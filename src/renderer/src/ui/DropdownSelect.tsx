import React, { useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, Search } from 'lucide-react'
import { PortalMenu } from './Menu'

export interface DropdownOption {
  value: string
  label: string
  hint?: string
  dotClass?: string
  icon?: React.ReactNode
}

interface DropdownSelectProps {
  value: string
  options: DropdownOption[]
  onChange: (value: string) => void
  placeholder?: string
  disabled?: boolean
  searchable?: boolean
  searchPlaceholder?: string
  size?: 'xs' | 'sm' | 'md'
  variant?: 'field' | 'pill' | 'ghost'
  align?: 'left' | 'right'
  menuWidthClass?: string
  leadingIcon?: React.ReactNode
  className?: string
  ariaLabel?: string
}

const SIZE_CLASSES: Record<'xs' | 'sm' | 'md', string> = {
  xs: 'h-6 px-2 text-caption gap-1.5 rounded-md',
  sm: 'h-7 px-2.5 text-footnote gap-1.5 rounded-md',
  md: 'h-8 px-3 text-body gap-2 rounded-md'
}

const VARIANT_CLASSES: Record<'field' | 'pill' | 'ghost', string> = {
  field:
    'w-full bg-window text-primary border border-separator-strong hover:border-accent/50 mv-sheen justify-between',
  pill:
    'bg-subtle hover:bg-subtle-hover text-primary border border-separator hover:border-separator-strong',
  ghost: 'bg-transparent hover:bg-subtle text-secondary hover:text-primary'
}

export const DropdownSelect: React.FC<DropdownSelectProps> = ({
  value,
  options,
  onChange,
  placeholder = '请选择',
  disabled = false,
  searchable = false,
  searchPlaceholder = '搜索选项…',
  size = 'md',
  variant = 'field',
  align = 'left',
  menuWidthClass = 'w-52',
  leadingIcon,
  className = '',
  ariaLabel
}) => {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const btnRef = useRef<HTMLButtonElement | null>(null)

  const selected = useMemo(
    () => options.find((opt) => opt.value === value) || null,
    [options, value]
  )

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return options
    return options.filter(
      (opt) =>
        opt.label.toLowerCase().includes(q) ||
        opt.value.toLowerCase().includes(q) ||
        (opt.hint && opt.hint.toLowerCase().includes(q))
    )
  }, [options, query])

  const handleClose = () => {
    setOpen(false)
    setQuery('')
  }

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation()
          if (!disabled) setOpen((v) => !v)
        }}
        className={`inline-flex items-center font-medium transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/35 disabled:opacity-45 disabled:pointer-events-none select-none ${
          SIZE_CLASSES[size]
        } ${VARIANT_CLASSES[variant]} ${open ? 'ring-2 ring-accent/25 border-accent/60' : ''} ${className}`}
      >
        <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
          {leadingIcon && <span className="shrink-0 opacity-80">{leadingIcon}</span>}
          {selected?.dotClass && (
            <span className={`w-2 h-2 rounded-full shrink-0 ${selected.dotClass}`} />
          )}
          {selected?.icon && <span className="shrink-0">{selected.icon}</span>}
          <span className="truncate">{selected ? selected.label : placeholder}</span>
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-tertiary shrink-0 transition-transform duration-150 ${
            open ? 'rotate-180 text-primary' : ''
          }`}
          strokeWidth={1.85}
        />
      </button>

      <PortalMenu
        open={open}
        anchorEl={btnRef.current}
        align={align}
        widthClass={menuWidthClass}
        onClose={handleClose}
      >
        {searchable && (
          <div className="px-1 pb-1.5 mb-1 border-b border-separator">
            <div className="relative flex items-center">
              <Search
                className="w-3.5 h-3.5 text-tertiary absolute left-2 pointer-events-none"
                strokeWidth={1.75}
              />
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && filtered.length > 0) {
                    e.preventDefault()
                    onChange(filtered[0].value)
                    handleClose()
                  }
                }}
                placeholder={searchPlaceholder}
                className="w-full h-7 pl-7 pr-2 rounded-md bg-subtle text-footnote text-primary placeholder:text-tertiary focus:outline-none focus:ring-1 focus:ring-accent/40 select-text"
              />
            </div>
          </div>
        )}

        <div className="max-h-60 overflow-y-auto space-y-0.5">
          {filtered.length === 0 ? (
            <div className="px-2.5 py-3 text-center text-caption text-tertiary">无匹配项</div>
          ) : (
            filtered.map((opt) => {
              const active = opt.value === value
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onChange(opt.value)
                    handleClose()
                  }}
                  className={`w-full h-7 px-2.5 rounded-md text-left flex items-center gap-2 transition-colors select-none ${
                    active
                      ? 'bg-accent-soft text-accent font-medium'
                      : 'text-primary hover:bg-subtle-hover'
                  }`}
                >
                  {opt.dotClass && (
                    <span className={`w-2 h-2 rounded-full shrink-0 ${opt.dotClass}`} />
                  )}
                  {opt.icon && <span className="shrink-0 opacity-85">{opt.icon}</span>}
                  <span className="flex-1 truncate text-footnote">{opt.label}</span>
                  {opt.hint && (
                    <span className="text-caption font-mono text-tertiary shrink-0">
                      {opt.hint}
                    </span>
                  )}
                  {active && <Check className="w-3.5 h-3.5 text-accent shrink-0" strokeWidth={2.2} />}
                </button>
              )
            })
          )}
        </div>
      </PortalMenu>
    </>
  )
}
