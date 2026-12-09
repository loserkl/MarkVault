import React from 'react'
import { usePresence } from '../hooks/usePresence'

interface SatinCollapseProps {
  open: boolean
  className?: string
  unmountOnExit?: boolean
  children: React.ReactNode
}

/**
 * Silky CSS Grid vertical accordion (0fr <-> 1fr + opacity + micro-translate).
 * Gives drawers, calendars, format bars, and folder trees butter-smooth expand AND collapse.
 */
export const SatinCollapse: React.FC<SatinCollapseProps> = ({
  open,
  className = '',
  unmountOnExit = false,
  children
}) => {
  const { present, phase } = usePresence(open, 250)
  if (unmountOnExit && !present) return null

  const expanded = open && phase === 'open'

  return (
    <div
      data-open={expanded}
      aria-hidden={!open}
      inert={!open}
      className={`mv-satin-collapse ${className}`}
    >
      <div className="mv-satin-collapse-inner">{children}</div>
    </div>
  )
}

interface SatinDrawerProps {
  open: boolean
  widthPx: number
  side?: 'left' | 'right'
  dragging?: boolean
  unmountOnExit?: boolean
  className?: string
  children: React.ReactNode
}

/**
 * Smooth horizontal drawer transition (width + opacity + micro-slide) for Outline & AI Panel.
 */
export const SatinDrawer: React.FC<SatinDrawerProps> = ({
  open,
  widthPx,
  side = 'right',
  dragging = false,
  unmountOnExit = true,
  className = '',
  children
}) => {
  const { present, phase } = usePresence(open, 250)
  if (unmountOnExit && !present) return null

  const visible = open && phase === 'open'

  return (
    <div
      data-dragging={dragging}
      data-open={visible}
      aria-hidden={!open}
      inert={!open}
      style={{
        width: visible ? `${widthPx}px` : '0px',
        opacity: visible ? 1 : 0,
        pointerEvents: visible ? 'auto' : 'none'
      }}
      className={`mv-satin-drawer shrink-0 h-full overflow-hidden ${className}`}
    >
      <div
        style={{
          width: `${widthPx}px`,
          transform: visible
            ? 'translate3d(0, 0, 0)'
            : side === 'right'
              ? 'translate3d(16px, 0, 0)'
              : 'translate3d(-16px, 0, 0)'
        }}
        className="mv-satin-drawer-inner h-full"
      >
        {children}
      </div>
    </div>
  )
}

interface LazyPresenceProps {
  open: boolean
  exitDurationMs?: number
  children: React.ReactNode
}

/**
 * Preserves React.lazy zero-startup-cost while keeping a modal mounted during its closing
 * animation so Sheet / QuickSearchModal gracefully dissolve instead of snapping out.
 */
export const LazyPresence: React.FC<LazyPresenceProps> = ({
  open,
  exitDurationMs = 190,
  children
}) => {
  const { present } = usePresence(open, exitDurationMs)
  if (!present) return null
  return <>{children}</>
}
