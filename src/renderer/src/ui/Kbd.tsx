import React from 'react'

interface KbdProps {
  keys: string
  isMac?: boolean
  className?: string
}

export function formatShortcut(keys: string, isMac = navigator.platform.includes('Mac')): string {
  return keys
    .replace(/Mod\+/gi, isMac ? '⌘' : 'Ctrl+')
    .replace(/Shift\+/gi, isMac ? '⇧' : 'Shift+')
    .replace(/Alt\+/gi, isMac ? '⌥' : 'Alt+')
}

export const Kbd: React.FC<KbdProps> = ({ keys, isMac, className = '' }) => {
  const formatted = formatShortcut(keys, isMac)
  return (
    <kbd
      className={`inline-flex items-center px-1.5 py-0.5 rounded-sm bg-subtle border border-separator font-mono text-caption text-secondary ${className}`}
    >
      {formatted}
    </kbd>
  )
}
