// 长选项列表支持搜索，打开时定位到输入框或已选项。
import React, { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, Search } from 'lucide-react'
import { scrollItemIntoView } from '../utils/scrollItemIntoView'
import { isScrollingActive } from '../utils/spotlight'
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
  readOnly?: boolean
  searchable?: boolean
  searchPlaceholder?: string
  size?: 'xs' | 'sm' | 'md'
  variant?: 'field' | 'pill' | 'ghost'
  align?: 'left' | 'right'
  menuWidthClass?: string
  leadingIcon?: React.ReactNode
  title?: string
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
      'bg-elevated mv-dropdown-field text-primary border border-separator-strong/90 hover:border-separator-strong shadow-control justify-between',
    open: 'bg-window text-primary border border-accent ring-[3px] ring-accent/15 shadow-control justify-between'
  },
  pill: {
    closed:
      'shrink-0 bg-subtle hover:bg-subtle-hover text-primary border border-separator hover:border-separator-strong',
    open: 'shrink-0 bg-subtle text-primary border border-accent/60 ring-2 ring-accent/20'
  },
  ghost: {
    closed: 'shrink-0 bg-transparent hover:bg-subtle text-secondary hover:text-primary',
    open: 'shrink-0 bg-subtle text-primary'
  }
}

export const DropdownSelect: React.FC<DropdownSelectProps> = ({
  value,
  options,
  onChange,
  placeholder = '请选择',
  disabled = false,
  readOnly = false,
  searchable = false,
  searchPlaceholder = '搜索选项…',
  size = 'md',
  variant = 'field',
  align = 'left',
  menuWidthClass = 'w-52',
  leadingIcon,
  title,
  className = '',
  ariaLabel
}) => {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [highlightIdx, setHighlightIdx] = useState(0)
  const btnRef = useRef<HTMLButtonElement | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)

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

  const selectedIndex = filtered.findIndex((option) => option.value === value)

  const revealOption = (index: number) => {
    const list = listRef.current
    const item = list?.children[index]
    if (list && item) scrollItemIntoView(list, item)
  }

  useLayoutEffect(() => {
    if (!open) return
    const index = Math.max(0, selectedIndex)
    setHighlightIdx(index)
    revealOption(index)
  }, [open, query, selectedIndex])

  const handleClose = () => {
    setOpen(false)
  }

  const hasExplicitWidth = /(?:^|\s)(?:!?w-\S+|flex-1|flex-auto)(?=\s|$)/.test(className)
  const hasExplicitRounded = /\brounded(?:-\S+)?\b/.test(className)
  const fieldWidthClass = variant === 'field' && !hasExplicitWidth ? 'w-full min-w-0' : 'min-w-0'
  const sizeClass = hasExplicitRounded
    ? SIZE_CLASSES[size].replace(/\brounded-\S+\s*/g, '').trim()
    : SIZE_CLASSES[size]

  const isInteractive = !disabled && !readOnly

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        disabled={disabled}
        aria-disabled={readOnly || disabled || undefined}
        tabIndex={readOnly ? -1 : undefined}
        title={readOnly ? undefined : title}
        aria-label={ariaLabel}
        aria-haspopup={readOnly ? undefined : 'listbox'}
        aria-expanded={readOnly ? undefined : open}
        onMouseDown={(e) => {
          if (!isInteractive) return
          e.preventDefault()
          e.stopPropagation()
        }}
        onClick={(e) => {
          if (!isInteractive) return
          e.stopPropagation()
          if (!open) setQuery('')
          setOpen(!open)
        }}
        onKeyDown={(e) => {
          if (!isInteractive && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault()
          }
        }}
        className={`mv-keyboard-focus inline-flex items-center whitespace-nowrap font-medium transition-[color,background-color,border-color,box-shadow] disabled:opacity-40 disabled:pointer-events-none select-none ${fieldWidthClass} ${
          sizeClass
        } ${open ? VARIANT_CLASSES[variant].open : VARIANT_CLASSES[variant].closed} ${
          readOnly ? 'pointer-events-none cursor-default' : ''
        } ${className}`}
      >
        <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
          {leadingIcon && <span className="shrink-0 opacity-80">{leadingIcon}</span>}
          {selected?.dotClass && (
            <span className={`mv-dropdown-dot w-2 h-2 rounded-full shrink-0 ${selected.dotClass}`} />
          )}
          {selected?.icon && <span className="shrink-0">{selected.icon}</span>}
          <span className="truncate">{selected ? selected.label : placeholder}</span>
        </span>
        {!readOnly && (
          <ChevronDown
            className={`w-3.5 h-3.5 text-tertiary shrink-0 transition-transform duration-[var(--mv-dur-fast)] ${
              open ? 'rotate-180 text-primary' : ''
            }`}
            strokeWidth={1.75}
          />
        )}
      </button>

      <PortalMenu
        open={open}
        anchorEl={btnRef.current}
        align={align}
        widthClass={menuWidthClass}
        onClose={handleClose}
      >
        {searchable && (
          <div className="px-1 pb-1.5 mb-1 border-b border-hairline">
            <div className="flex items-center gap-1.5 h-7 px-2 rounded-md border border-separator bg-chrome text-tertiary focus-within:border-accent focus-within:bg-window focus-within:ring-2 focus-within:ring-accent/15 transition-colors">
              <Search
                className="w-3.5 h-3.5 shrink-0 pointer-events-none"
                strokeWidth={1.75}
              />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return
                  if (e.key === 'Escape' && query.length > 0) {
                    e.preventDefault()
                    e.stopPropagation()
                    setQuery('')
                    return
                  }
                  if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && filtered.length > 0) {
                    e.preventDefault()
                    const index = (highlightIdx + (e.key === 'ArrowDown' ? 1 : -1) + filtered.length) % filtered.length
                    setHighlightIdx(index)
                    revealOption(index)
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
                className="min-w-0 flex-1 bg-transparent text-caption text-primary placeholder:text-tertiary focus:outline-none select-text"
              />
            </div>
          </div>
        )}

        <div ref={listRef} className="max-h-60 overflow-y-auto mv-thin-scroll space-y-0.5">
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
                  onPointerMove={(event) => {
                    if (searchable && event.pointerType !== 'touch' && idx !== highlightIdx && !isScrollingActive()) {
                      setHighlightIdx(idx)
                    }
                  }}
                  onClick={() => {
                    onChange(opt.value)
                    handleClose()
                  }}
                  className={`mv-menu-row w-full text-left flex items-center gap-2 select-none ${
                    highlighted
                      ? 'bg-subtle-hover text-primary'
                      : active
                        ? 'text-primary font-medium hover:bg-subtle focus-visible:bg-subtle'
                        : 'text-primary hover:bg-subtle focus-visible:bg-subtle'
                  }`}
                >
                  {opt.dotClass && (
                    <span className={`mv-dropdown-dot w-2 h-2 rounded-full shrink-0 ${opt.dotClass}`} />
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
