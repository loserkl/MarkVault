import React, { useLayoutEffect, useRef, useState } from 'react'

export interface SegmentedOption<T extends string> {
  value: T
  label: string
}

interface SegmentedControlProps<T extends string> {
  label?: string
  value: T
  options: Array<SegmentedOption<T>>
  onChange: (value: T) => void
  className?: string
  fullWidth?: boolean
}

export function SegmentedControl<T extends string>({
  label,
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
      aria-label={label}
      className={`mv-control-track relative inline-flex items-center p-[3px] rounded-[9px] ${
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
          className="mv-seg-thumb mv-control-thumb pointer-events-none absolute top-[3px] bottom-[3px] left-0 rounded-[7px]"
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
            className={`mv-keyboard-focus relative z-[1] px-2.5 h-[24px] rounded-[7px] text-footnote transition-colors duration-150 select-none active:scale-[0.97] ${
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
