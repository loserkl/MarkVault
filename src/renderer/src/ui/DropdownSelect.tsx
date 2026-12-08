import React, { useEffect, useMemo, useRef, useState } from 'react'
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
  xs: 'h-6 px-2 text-caption gap-1.5 rounded-sm',
  sm: 'h-7 px-2.5 text-footnote gap-1.5 rounded-md',
  md: 'h-8 px-3 text-body gap-2 rounded-md'
}

const VARIANT_CLASSES: Record<'field' | 'pill' | 'ghost', { closed: string; open: string }> = {
  field: {
    closed:
      'w-full bg-window text-primary border border-separator-strong hover:border-accent/50 shadow-card justify-between',
    open: 'w-full bg-window text-primary border border-accent ring-2 ring-accent/20 shadow-card justify-between'
  },
  pill: {
    closed:
      'bg-subtle hover:bg-subtle-hover text-primary border border-separator hover:border-separator-strong',
    open: 'bg-subtle text-primary border border-accent/60 ring-2 ring-accent/20'
  },
  ghost: {
    closed: 'bg-transparent hover:bg-subtle text-secondary hover:text-primary',
    open: 'bg-subtle text-primary'
  }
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
  const [highlightIdx, setHighlightIdx] = useState(0)
  const btnRef = useRef<HTMLButtonElement | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)
  const searchInputRef = useRef<HTMLInputElement | null>(null)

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

  useEffect(() => {
    if (!open) return
    const activeIdx = filtered.findIndex((o) => o.value === value)
    setHighlightIdx(activeIdx >= 0 ? activeIdx : 0)
  }, [open, query, filtered, value])

  useEffect(() => {
    if (!open || !searchable) return
    const raf = requestAnimationFrame(() => {
      searchInputRef.current?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(raf)
  }, [open, searchable])

  useEffect(() => {
    if (!open || !listRef.current) return
    const list = listRef.current
    const item = list.children[highlightIdx] as HTMLElement | undefined
    if (!item) return
    // Adjust only the menu's internal scrollTop so ancestor editor scrollbars NEVER jump
    const itemTop = item.offsetTop
    const itemBottom = itemTop + item.offsetHeight
    if (itemTop < list.scrollTop) {
      list.scrollTop = itemTop
    } else if (itemBottom > list.scrollTop + list.clientHeight) {
      list.scrollTop = itemBottom - list.clientHeight
    }
  }, [open, highlightIdx])

  const handleClose = () => {
    setOpen(false)
  }

  useEffect(() => {
    if (open) setQuery('')
  }, [open])

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onMouseDown={(e) => {
          e.preventDefault()
          e.stopPropagation()
        }}
        onClick={(e) => {
          e.stopPropagation()
          if (!disabled) setOpen((v) => !v)
        }}
        className={`mv-keyboard-focus inline-flex items-center font-medium transition-[color,background-color,border-color,box-shadow] disabled:opacity-40 disabled:pointer-events-none select-none ${
          SIZE_CLASSES[size]
        } ${open ? VARIANT_CLASSES[variant].open : VARIANT_CLASSES[variant].closed} ${className}`}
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
          className={`w-3.5 h-3.5 text-tertiary shrink-0 transition-transform duration-[var(--mv-dur-fast)] ${
            open ? 'rotate-180 text-primary' : ''
          }`}
          strokeWidth={1.75}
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
                ref={searchInputRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return
                  if (e.key === 'ArrowDown' && filtered.length > 0) {
                    e.preventDefault()
                    setHighlightIdx((i) => (i + 1) % filtered.length)
                  } else if (e.key === 'ArrowUp' && filtered.length > 0) {
                    e.preventDefault()
                    setHighlightIdx((i) => (i - 1 + filtered.length) % filtered.length)
                  } else if (e.key === 'Enter' && filtered.length > 0) {
                    e.preventDefault()
                    const chosen = filtered[Math.min(highlightIdx, filtered.length - 1)]
                    if (chosen) {
                      onChange(chosen.value)
                      handleClose()
                    }
                  }
                }}
                placeholder={searchPlaceholder}
                className="w-full h-7 pl-7 pr-2 rounded-md bg-subtle text-footnote text-primary placeholder:text-tertiary focus:outline-none focus:ring-1 focus:ring-accent/40 select-text"
              />
            </div>
          </div>
        )}

        <div ref={listRef} className="max-h-60 overflow-y-auto space-y-0.5">
          {filtered.length === 0 ? (
            <div className="px-2.5 py-3 text-center text-caption text-tertiary">无匹配项</div>
          ) : (
            filtered.map((opt, idx) => {
              const active = opt.value === value
              const highlighted = searchable && idx === highlightIdx
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="menuitem"
                  onMouseEnter={() => setHighlightIdx(idx)}
                  onClick={() => {
                    onChange(opt.value)
                    handleClose()
                  }}
                  className={`mv-menu-row w-full text-left flex items-center gap-2 select-none ${
                    active
                      ? 'bg-accent-soft text-accent font-medium'
                      : highlighted
                        ? 'bg-subtle-hover text-primary'
                        : 'text-primary hover:bg-subtle focus-visible:bg-subtle'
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
                  {active && <Check className="w-3.5 h-3.5 text-accent shrink-0" strokeWidth={2} />}
                </button>
              )
            })
          )}
        </div>
      </PortalMenu>
    </>
  )
}
