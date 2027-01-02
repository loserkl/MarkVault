import React, { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Calendar, ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from './Button'
import { IconButton } from './IconButton'
import { Popover } from './Menu'

export interface DateFieldProps {
  mode?: 'date' | 'month'
  value: string
  onChange: (value: string) => void
  label?: string
  ariaLabel?: string
  placeholder?: string
  controlSize?: 'sm' | 'md'
  min?: string
  max?: string
  disabled?: boolean
  className?: string
}

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'] as const
const MONTHS = ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'] as const

const pad2 = (n: number) => String(n).padStart(2, '0')
const formatDate = (y: number, m: number, d: number) => `${y}-${pad2(m)}-${pad2(d)}`
const formatMonth = (y: number, m: number) => `${y}-${pad2(m)}`

function parseIsoParts(value: string): { year: number; month: number; day: number } | null {
  const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(value.trim())
  if (!m) return null
  const year = Number(m[1])
  const month = Number(m[2])
  const day = m[3] ? Number(m[3]) : 1
  if (year < 1000 || year > 9999 || month < 1 || month > 12 || day < 1 || day > 31) return null
  return { year, month, day }
}

function getTodayParts() {
  const now = new Date()
  return { year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() }
}

function formatDisplay(value: string, mode: 'date' | 'month', placeholder?: string): { text: string; isPlaceholder: boolean } {
  const parsed = parseIsoParts(value)
  if (!parsed) {
    return {
      text: placeholder ?? (mode === 'month' ? '选择月份' : '选择日期'),
      isPlaceholder: true
    }
  }
  if (mode === 'month') {
    return { text: `${parsed.year}年${parsed.month}月`, isPlaceholder: false }
  }
  return { text: formatDate(parsed.year, parsed.month, parsed.day), isPlaceholder: false }
}

export const DateField: React.FC<DateFieldProps> = ({
  mode = 'date',
  value,
  onChange,
  label,
  ariaLabel,
  placeholder,
  controlSize = 'md',
  min,
  max,
  disabled = false,
  className = ''
}) => {
  const fieldId = useId()
  const triggerRef = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const today = getTodayParts()
  const parsed = parseIsoParts(value)
  const [viewYear, setViewYear] = useState(parsed?.year ?? today.year)
  const [viewMonth, setViewMonth] = useState(parsed?.month ?? today.month)
  const [yearInput, setYearInput] = useState(String(parsed?.year ?? today.year))
  const [manualText, setManualText] = useState(value)

  useEffect(() => {
    if (!open) return
    const cur = parseIsoParts(value) ?? getTodayParts()
    setViewYear(cur.year)
    setViewMonth(cur.month)
    setYearInput(String(cur.year))
    setManualText(value)
  }, [open, value])

  const minYear = parseIsoParts(min ?? '')?.year ?? 1800
  const maxYear = parseIsoParts(max ?? '')?.year ?? 2100

  const isOutOfRange = (candidate: string): boolean => {
    if (min && candidate < min) return true
    if (max && candidate > max) return true
    return false
  }

  const calendarCells = useMemo(() => {
    if (mode !== 'date') return []
    const firstDay = new Date(viewYear, viewMonth - 1, 1)
    const offset = (firstDay.getDay() + 6) % 7 // Monday = 0
    const daysInMonth = new Date(viewYear, viewMonth, 0).getDate()
    const cells: Array<{ iso: string; day: number; disabled: boolean } | null> = []
    for (let i = 0; i < offset; i++) cells.push(null)
    for (let d = 1; d <= daysInMonth; d++) {
      const iso = formatDate(viewYear, viewMonth, d)
      cells.push({ iso, day: d, disabled: isOutOfRange(iso) })
    }
    return cells
  }, [mode, viewYear, viewMonth, min, max])

  const stepMonth = (delta: number) => {
    let nextM = viewMonth + delta
    let nextY = viewYear
    if (nextM < 1) {
      nextM = 12
      nextY -= 1
    } else if (nextM > 12) {
      nextM = 1
      nextY += 1
    }
    nextY = Math.max(minYear, Math.min(maxYear, nextY))
    setViewYear(nextY)
    setViewMonth(nextM)
    setYearInput(String(nextY))
  }

  const stepYear = (delta: number) => {
    const nextY = Math.max(minYear, Math.min(maxYear, viewYear + delta))
    setViewYear(nextY)
    setYearInput(String(nextY))
  }

  const commitManual = (raw: string) => {
    const trimmed = raw.trim().replace(/\//g, '-')
    const p = parseIsoParts(trimmed)
    if (!p) return
    const iso = mode === 'month' ? formatMonth(p.year, p.month) : formatDate(p.year, p.month, p.day)
    if (isOutOfRange(iso)) return
    onChange(iso)
    setViewYear(p.year)
    setViewMonth(p.month)
    setYearInput(String(p.year))
    setOpen(false)
  }

  const display = formatDisplay(value, mode, placeholder)
  const heightCls = controlSize === 'sm' ? 'h-7 px-2.5 text-footnote' : 'h-8 px-3 text-body'
  const todayIso = formatDate(today.year, today.month, today.day)
  const thisMonthIso = formatMonth(today.year, today.month)
  const hasExplicitWidth = /\b(?:!?w-|flex-)/.test(className)

  const control = (
    <>
      <button
        id={fieldId}
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel ?? label ?? (mode === 'month' ? '选择月份' : '选择日期')}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`mv-field inline-flex items-center justify-between gap-2 ${
          label || !hasExplicitWidth ? 'w-full' : ''
        } rounded-md bg-window border border-separator-strong/90 hover:border-separator-strong focus:border-accent focus:outline-none focus:ring-[3px] focus:ring-accent/15 disabled:opacity-40 disabled:pointer-events-none tabular-nums text-left ${heightCls} ${
          display.isPlaceholder ? 'text-tertiary' : 'text-primary'
        } ${label ? '' : className}`}
      >
        <span className="truncate">{display.text}</span>
        <Calendar className="w-3.5 h-3.5 text-tertiary shrink-0" strokeWidth={1.75} aria-hidden="true" />
      </button>

      <Popover
        open={open}
        anchorEl={triggerRef.current}
        onClose={() => setOpen(false)}
        align="left"
        widthClass={mode === 'month' ? 'w-56' : 'w-64'}
        label={ariaLabel ?? label ?? (mode === 'month' ? '选择月份' : '选择日期')}
      >
        <div className="p-2.5 space-y-2.5 select-none">
          {mode === 'month' ? (
            <>
              <div className="flex items-center justify-between gap-1">
                <IconButton size="xs" label="上一年" onClick={() => stepYear(-1)}>
                  <ChevronLeft className="w-3.5 h-3.5" strokeWidth={1.75} />
                </IconButton>
                <span className="text-footnote font-semibold tabular-nums text-primary">{viewYear}年</span>
                <IconButton size="xs" label="下一年" onClick={() => stepYear(1)}>
                  <ChevronRight className="w-3.5 h-3.5" strokeWidth={1.75} />
                </IconButton>
              </div>
              <div className="grid grid-cols-3 gap-1">
                {MONTHS.map((mLabel, idx) => {
                  const iso = formatMonth(viewYear, idx + 1)
                  const active = value === iso
                  const isDisabled = isOutOfRange(iso)
                  return (
                    <button
                      key={iso}
                      type="button"
                      disabled={isDisabled}
                      onClick={() => {
                        onChange(iso)
                        setOpen(false)
                      }}
                      className={`mv-keyboard-focus h-8 rounded-lg text-caption font-medium tabular-nums transition-colors disabled:opacity-35 disabled:pointer-events-none ${
                        active
                          ? 'bg-ink text-on-ink shadow-xs'
                          : iso === thisMonthIso
                            ? 'bg-accent-soft text-accent hover:bg-accent-soft'
                            : 'text-primary hover:bg-subtle'
                      }`}
                    >
                      {mLabel}
                    </button>
                  )
                })}
              </div>
              <div className="flex items-center justify-between pt-1 border-t border-hairline">
                <Button
                  size="xs"
                  variant="plain"
                  disabled={isOutOfRange(thisMonthIso)}
                  onClick={() => {
                    onChange(thisMonthIso)
                    setOpen(false)
                  }}
                >
                  本月
                </Button>
                <span className="text-caption text-tertiary tabular-nums">{value || '—'}</span>
              </div>
            </>
          ) : (
            <>
              <div className="flex items-center justify-between gap-1">
                <IconButton size="xs" label="上个月" onClick={() => stepMonth(-1)}>
                  <ChevronLeft className="w-3.5 h-3.5" strokeWidth={1.75} />
                </IconButton>
                <div className="flex items-center gap-1">
                  <input
                    type="text"
                    inputMode="numeric"
                    aria-label="年份"
                    value={yearInput}
                    onChange={(e) => {
                      const raw = e.target.value.replace(/[^\d]/g, '').slice(0, 4)
                      setYearInput(raw)
                      const n = Number(raw)
                      if (raw.length === 4 && n >= minYear && n <= maxYear) {
                        setViewYear(n)
                      }
                    }}
                    onBlur={() => setYearInput(String(viewYear))}
                    className="w-12 h-6 px-1 text-center text-footnote font-semibold tabular-nums rounded-md bg-subtle/70 border border-transparent hover:border-separator focus:border-accent focus:bg-window focus:outline-none text-primary"
                  />
                  <span className="text-footnote font-semibold text-primary tabular-nums">{viewMonth}月</span>
                </div>
                <IconButton size="xs" label="下个月" onClick={() => stepMonth(1)}>
                  <ChevronRight className="w-3.5 h-3.5" strokeWidth={1.75} />
                </IconButton>
              </div>
              <div className="grid grid-cols-7 gap-0.5 text-center">
                {WEEKDAYS.map((w) => (
                  <span key={w} className="h-6 leading-6 text-caption text-tertiary font-medium">
                    {w}
                  </span>
                ))}
                {calendarCells.map((cell, idx) =>
                  cell ? (
                    <button
                      key={cell.iso}
                      type="button"
                      disabled={cell.disabled}
                      onClick={() => {
                        onChange(cell.iso)
                        setOpen(false)
                      }}
                      className={`mv-keyboard-focus h-7 rounded-md text-caption tabular-nums transition-colors disabled:opacity-30 disabled:pointer-events-none ${
                        value === cell.iso
                          ? 'bg-ink text-on-ink font-semibold shadow-xs'
                          : cell.iso === todayIso
                            ? 'bg-accent-soft text-accent font-medium'
                            : 'text-primary hover:bg-subtle'
                      }`}
                    >
                      {cell.day}
                    </button>
                  ) : (
                    <span key={`empty-${idx}`} aria-hidden="true" />
                  )
                )}
              </div>
              <div className="flex items-center gap-1.5 pt-1.5 border-t border-hairline">
                <input
                  type="text"
                  aria-label="直接输入日期"
                  placeholder="YYYY-MM-DD"
                  value={manualText}
                  onChange={(e) => setManualText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      commitManual(manualText)
                    }
                  }}
                  className="flex-1 min-w-0 h-7 px-2 rounded-md text-caption tabular-nums bg-window border border-separator focus:border-accent focus:outline-none text-primary placeholder:text-tertiary select-text"
                />
                <Button
                  size="xs"
                  variant="plain"
                  disabled={isOutOfRange(todayIso)}
                  onClick={() => {
                    onChange(todayIso)
                    setOpen(false)
                  }}
                >
                  今天
                </Button>
              </div>
            </>
          )}
        </div>
      </Popover>
    </>
  )

  if (!label) return control
  return (
    <div className={`space-y-1 min-w-0 ${className}`}>
      <label htmlFor={fieldId} className="block text-footnote font-medium text-secondary">{label}</label>
      {control}
    </div>
  )
}
