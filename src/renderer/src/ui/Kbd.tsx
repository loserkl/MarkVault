import React from 'react'

interface KbdProps {
  keys: string
  isMac?: boolean
  inverted?: boolean
  className?: string
}

export function formatShortcut(keys: string, isMac = navigator.platform.includes('Mac')): string {
  return keys
    .replace(/(?:CommandOrControl|CmdOrCtrl|Mod)\+/gi, isMac ? '⌘' : 'Ctrl+')
    .replace(/(?:Command|Cmd)\+/gi, isMac ? '⌘' : 'Win+')
    .replace(/Super\+/gi, isMac ? '⌘' : 'Win+')
    .replace(/(?:Control|Ctrl)\+/gi, isMac ? '⌃' : 'Ctrl+')
    .replace(/Shift\+/gi, isMac ? '⇧' : 'Shift+')
    .replace(/(?:Alt|Option)\+/gi, isMac ? '⌥' : 'Alt+')
}

export const Kbd: React.FC<KbdProps> = ({ keys, isMac, inverted = false, className = '' }) => {
  const formatted = formatShortcut(keys, isMac)
  return (
    <kbd
      data-inverted={inverted ? 'true' : undefined}
      className={`mv-kbd inline-flex items-center px-1.5 py-0.5 rounded-sm font-mono text-micro leading-none select-none ${
        inverted
          ? 'bg-hud-text/15 border border-hud-text/20 text-hud-text'
          : 'bg-elevated/95 border border-separator-strong/80 text-secondary'
      } ${className}`}
    >
      {formatted}
    </kbd>
  )
}
