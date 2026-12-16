import { useLayoutEffect, useRef, useState } from 'react'

export interface SegmentedOption<T extends string> {
  value: T
  label: string
  icon?: React.ReactNode
  ariaLabel?: string
}

interface SegmentedControlProps<T extends string> {
  label?: string
  value: T
  options: Array<SegmentedOption<T>>
  onChange: (value: T) => void
  panelId?: string
  className?: string
  size?: 'sm' | 'md'
  fullWidth?: boolean
  disabled?: boolean
}

export function SegmentedControl<T extends string>({
  label,
  value,
  options,
  onChange,
  panelId,
  className = '',
  size = 'sm',
  fullWidth = false,
  disabled = false
}: SegmentedControlProps<T>) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([])
  const [thumb, setThumb] = useState<{ left: number; width: number; animate: boolean } | null>(null)
  const prevActiveIdxRef = useRef<number>(-1)

  const activeIdx = options.findIndex((o) => o.value === value)
  const labelsKey = options.map((o) => `${o.value}:${o.label}`).join('\u0000')

  useLayoutEffect(() => {
    const el = activeIdx >= 0 ? itemRefs.current[activeIdx] : null
    if (!el) {
      setThumb(null)
      prevActiveIdxRef.current = activeIdx
      return
    }
    const switchedTab = prevActiveIdxRef.current >= 0 && prevActiveIdxRef.current !== activeIdx
    prevActiveIdxRef.current = activeIdx
    const measure = (animate: boolean) => {
      const width = el.offsetWidth
      const left = el.offsetLeft
      if (width <= 0) return
      setThumb((prev) => {
        // Never animate from 0px / hidden state or when position is unchanged
        const allowAnim = animate && Boolean(prev && prev.width > 0)
        if (prev && prev.left === left && prev.width === width && prev.animate === allowAnim) {
          return prev
        }
        return { left, width, animate: allowAnim }
      })
    }
    measure(switchedTab)
    let resizeRaf: number | null = null
    const scheduleMeasure = () => {
      if (resizeRaf !== null) {
        return
      }
      resizeRaf = window.requestAnimationFrame(() => {
        resizeRaf = null
        measure(false)
      })
    }
    const observer = new ResizeObserver(scheduleMeasure)
    observer.observe(el)
    if (containerRef.current) {
      observer.observe(containerRef.current)
    }
    return () => {
      if (resizeRaf !== null) {
        window.cancelAnimationFrame(resizeRaf)
      }
      observer.disconnect()
    }
  }, [activeIdx, labelsKey, fullWidth])

  return (
    <div
      ref={containerRef}
      role="tablist"
      aria-label={label}
      onKeyDown={(event) => {
        if (disabled || options.length === 0) return
        const step = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0
        if (!step) {
          return
        }
        event.preventDefault()
        const baseIdx = activeIdx < 0 ? 0 : activeIdx
        const index = (baseIdx + step + options.length) % options.length
        onChange(options[index].value)
        itemRefs.current[index]?.focus()
      }}
      className={`mv-control-track isolate relative inline-flex items-center p-0.5 rounded-lg ${
        fullWidth ? 'w-full min-w-0' : 'shrink-0'
      } ${disabled ? 'opacity-50 pointer-events-none' : ''} ${className}`}
    >
      {thumb && (
        <span
          aria-hidden="true"
          data-animate={thumb.animate ? 'true' : 'false'}
          style={{
            width: `${thumb.width}px`,
            transform: `translateX(${thumb.left}px)`
          }}
          className="mv-seg-thumb mv-control-thumb pointer-events-none absolute top-0.5 bottom-0.5 left-0 rounded-md"
        />
      )}
      {options.map((opt, idx) => {
        const active = opt.value === value
        return (
          <button
            key={opt.value}
            ref={(el) => {
              itemRefs.current[idx] = el
            }}
            type="button"
            role="tab"
            disabled={disabled}
            aria-label={opt.ariaLabel}
            title={opt.ariaLabel}
            data-value={opt.value}
            id={panelId ? `${panelId}-${opt.value}` : undefined}
            aria-controls={panelId}
            aria-selected={active}
            tabIndex={active || (activeIdx < 0 && idx === 0) ? 0 : -1}
            onClick={() => !disabled && onChange(opt.value)}
            className={`mv-keyboard-focus relative z-[1] focus-visible:z-[2] inline-flex items-center justify-center ${
              size === 'sm' ? 'gap-1' : 'gap-1.5'
            } whitespace-nowrap ${
              opt.label ? 'px-2.5' : 'px-2'
            } ${size === 'sm' ? 'h-6' : 'h-7'} rounded-md text-footnote font-medium transition-colors duration-[var(--mv-dur-fast)] select-none ${
              fullWidth ? 'flex-1 min-w-0' : 'shrink-0'
            } ${
              active
                ? 'text-primary'
                : 'text-secondary hover:text-primary'
            }`}
          >
            {opt.icon}
            {opt.label && <span className={fullWidth ? 'truncate' : undefined}>{opt.label}</span>}
          </button>
        )
      })}
    </div>
  )
}
