// 受控开关向调用方返回下一状态，支持键盘切换。
import React from 'react'

interface SwitchProps {
  id?: string
  checked: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
  ariaLabel?: string
  'aria-label'?: string
}

export const Switch: React.FC<SwitchProps> = ({
  id,
  checked,
  onChange,
  disabled = false,
  ariaLabel,
  'aria-label': ariaLabelAttr
}) => (
  <button
    id={id}
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={ariaLabel ?? ariaLabelAttr}
    disabled={disabled}
    onClick={() => onChange(!checked)}
    className={`mv-switch mv-keyboard-focus relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-[background-color,transform,box-shadow] duration-[var(--mv-dur-base)] active:scale-[0.95] disabled:opacity-40 ${
      checked ? 'bg-accent shadow-xs' : 'bg-separator-strong/90 shadow-inset'
    }`}
  >
    <span
      style={{ transitionTimingFunction: 'var(--mv-ease-spring)' }}
      className={`mv-switch-thumb pointer-events-none inline-block h-4 w-4 transform rounded-full shadow-xs transition-[transform,scale] duration-[var(--mv-dur-base)] ${
        checked
          ? 'translate-x-4 mv-switch-thumb-checked shadow-control'
          : 'translate-x-0 bg-elevated ring-1 ring-separator-strong/60'
      }`}
    />
  </button>
)
