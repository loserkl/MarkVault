import React, { useEffect, useState } from 'react'
import { Sparkles } from 'lucide-react'

export interface LaunchLoadingOverlayProps {
  title?: string
  subtitle?: string
  compact?: boolean
  /** Delay before showing (ms). Use 0 for immediate cold-start screens, 100–150 for cached modal switches. */
  delayMs?: number
  className?: string
}

/**
 * Calm, Apple Sequoia × Linear-grade launch loading surface used during cold plugin loads,
 * in-window plugin switches, and widget hydration. Uses strictly semantic tokens (zero hex).
 */
export const LaunchLoadingOverlay: React.FC<LaunchLoadingOverlayProps> = ({
  title = 'MarkVault',
  subtitle = '正在准备界面…',
  compact = false,
  delayMs = 0,
  className = ''
}) => {
  const [visible, setVisible] = useState(delayMs <= 0)

  useEffect(() => {
    if (delayMs <= 0) {
      setVisible(true)
      return
    }
    const timer = window.setTimeout(() => setVisible(true), delayMs)
    return () => window.clearTimeout(timer)
  }, [delayMs])

  if (!visible) {
    return <div className={`flex-1 min-h-0 bg-window ${className}`} aria-busy="true" />
  }

  return (
    <div
      role="status"
      aria-busy="true"
      aria-live="polite"
      className={`flex-1 min-h-0 w-full h-full flex flex-col items-center justify-center bg-window select-none mv-launch-fade-in ${
        compact ? 'px-4 py-6 gap-3' : 'px-6 py-10 gap-4'
      } ${className}`}
    >
      <div className="relative flex items-center justify-center">
        <span
          aria-hidden="true"
          className={`absolute rounded-full bg-accent/20 mv-launch-halo ${
            compact ? 'w-14 h-14' : 'w-20 h-20'
          }`}
        />
        <span
          className={`relative flex items-center justify-center rounded-xl border border-accent/25 bg-accent-soft text-accent shadow-card mv-launch-badge ${
            compact ? 'w-10 h-10' : 'w-12 h-12'
          }`}
        >
          <Sparkles className={compact ? 'w-5 h-5' : 'w-6 h-6'} strokeWidth={1.75} />
        </span>
      </div>

      <div className="text-center space-y-1 max-w-xs">
        <div className={`font-semibold text-primary tracking-tight truncate ${compact ? 'text-footnote' : 'text-headline'}`}>
          {title}
        </div>
        {subtitle && <div className="text-caption text-tertiary truncate">{subtitle}</div>}
      </div>

      <div
        aria-hidden="true"
        className={`relative overflow-hidden rounded-full bg-separator/80 ${compact ? 'w-24 h-[3px]' : 'w-32 h-[3px]'}`}
      >
        <div className="absolute inset-y-0 left-0 rounded-full bg-accent mv-progress-indeterminate" />
      </div>
    </div>
  )
}
