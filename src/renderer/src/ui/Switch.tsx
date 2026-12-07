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
    className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent shadow-inner transition-colors duration-[var(--mv-dur-base)] active:scale-[0.92] focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 disabled:opacity-40 ${
      checked ? 'bg-accent' : 'bg-separator-strong'
    }`}
  >
    <span
      style={{ transitionTimingFunction: 'var(--mv-ease-spring)' }}
      className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-card ring-1 ring-hairline transition-transform duration-[var(--mv-dur-base)] ${
        checked ? 'translate-x-4' : 'translate-x-0'
      }`}
    />
  </button>
)
