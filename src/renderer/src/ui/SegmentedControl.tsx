import React, { useLayoutEffect, useRef, useState } from 'react'

export interface SegmentedOption<T extends string> {
  value: T
  label: string
}

interface SegmentedControlProps<T extends string> {
  value: T
  options: Array<SegmentedOption<T>>
  onChange: (value: T) => void
  className?: string
  fullWidth?: boolean
}

export function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
  className = '',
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
    setThumb({ left: el.offsetLeft, width: el.offsetWidth })
  }, [activeIdx, options.length, fullWidth])

  return (
    <div
      ref={containerRef}
      role="tablist"
      className={`relative inline-flex items-center p-0.5 rounded-lg bg-subtle border border-separator/80 ${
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
          className="mv-seg-thumb pointer-events-none absolute top-0.5 bottom-0.5 left-0 rounded-md bg-elevated shadow-card ring-1 ring-black/[0.045] dark:ring-white/[0.08] mv-sheen"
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
            aria-selected={active}
            onClick={() => onChange(opt.value)}
            className={`relative z-[1] px-3 h-[26px] rounded-md text-footnote transition-colors duration-150 select-none active:scale-[0.97] ${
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
