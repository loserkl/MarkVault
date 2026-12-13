// 按当前平台将组合键转换为 macOS 符号或 Windows 文本。
import React from 'react'
import { formatShortcut as formatPlatformShortcut } from '@shared/shortcutFormat'

interface KbdProps {
  keys: string
  isMac?: boolean
  inverted?: boolean
  className?: string
}

export function formatShortcut(keys: string, isMac = navigator.platform.includes('Mac')): string {
  return formatPlatformShortcut(keys, isMac)
}

export const Kbd: React.FC<KbdProps> = ({ keys, isMac, inverted = false, className = '' }) => {
  const formatted = formatShortcut(keys, isMac)
  return (
    <kbd
      data-inverted={inverted ? 'true' : undefined}
      className={`mv-kbd inline-flex shrink-0 items-center whitespace-nowrap px-1.5 py-0.5 rounded-sm font-mono text-micro leading-none select-none ${
        inverted
          ? 'bg-hud-text/15 border border-hud-text/20 text-hud-text'
          : 'bg-elevated/95 border border-separator-strong/80 text-secondary'
      } ${className}`}
    >
      {formatted}
    </kbd>
  )
}
