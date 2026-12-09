import { useLayoutEffect, useRef, useState } from 'react'

export interface SegmentedOption<T extends string> {
  value: T
  label: string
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
}

export function SegmentedControl<T extends string>({
  label,
  value,
  options,
  onChange,
  panelId,
  className = '',
  size = 'md',
  fullWidth = false
}: SegmentedControlProps<T>) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([])
  const [thumb, setThumb] = useState<{ left: number; width: number } | null>(null)

  const activeIdx = options.findIndex((o) => o.value === value)

  useLayoutEffect(() => {
    const el = activeIdx >= 0 ? itemRefs.current[activeIdx] : null
    if (!el) {
      setThumb(null)
      return
    }
    const measure = () => setThumb({ left: el.offsetLeft, width: el.offsetWidth })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    if (containerRef.current) observer.observe(containerRef.current)
    return () => observer.disconnect()
  }, [activeIdx, options.length, fullWidth])

  return (
    <div
      ref={containerRef}
      role="tablist"
      aria-label={label}
      onKeyDown={(event) => {
        const step = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0
        if (!step) return
        event.preventDefault()
        const index = (activeIdx + step + options.length) % options.length
        onChange(options[index].value)
        itemRefs.current[index]?.focus()
      }}
      className={`mv-control-track isolate relative inline-flex items-center p-0.5 rounded-md ${
        fullWidth ? 'w-full' : ''
      } ${className}`}
    >
      {thumb && (
        <span
          aria-hidden="true"
          style={{
            width: `${thumb.width}px`,
            transform: `translateX(${thumb.left}px)`
          }}
          className="mv-seg-thumb mv-control-thumb pointer-events-none absolute top-0.5 bottom-0.5 left-0 rounded-sm"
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
            id={panelId ? `${panelId}-${opt.value}` : undefined}
            aria-controls={panelId}
            aria-selected={active}
            tabIndex={active || (activeIdx < 0 && idx === 0) ? 0 : -1}
            onClick={() => onChange(opt.value)}
            className={`mv-keyboard-focus relative z-[1] inline-flex items-center justify-center whitespace-nowrap px-2.5 ${size === 'sm' ? 'h-6' : 'h-7'} rounded-sm text-footnote transition-[color,transform] duration-[var(--mv-dur-fast)] select-none active:scale-[0.97] ${
              fullWidth ? 'flex-1' : ''
            } ${
              active
                ? 'text-primary font-medium'
                : 'text-secondary hover:text-primary'
            }`}
          >
            {opt.label}
          </button>
        )
      })}
    </div>
  )
}
