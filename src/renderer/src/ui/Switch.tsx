import React from 'react'

interface SwitchProps {
  checked: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
  ariaLabel?: string
}

export const Switch: React.FC<SwitchProps> = ({ checked, onChange, disabled = false, ariaLabel }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={ariaLabel}
    disabled={disabled}
    onClick={() => onChange(!checked)}
    className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent shadow-inner transition-colors duration-200 active:scale-[0.94] focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 disabled:opacity-45 ${
      checked ? 'bg-success' : 'bg-separator-strong'
    }`}
  >
    <span
      style={{ transitionTimingFunction: 'var(--mv-ease-spring)' }}
      className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-card ring-1 ring-black/[0.06] transition-transform duration-200 ${
        checked ? 'translate-x-4' : 'translate-x-0'
      }`}
    />
  </button>
)
