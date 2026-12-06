import { useEffect, useState } from 'react'

export type PresencePhase = 'entering' | 'open' | 'closing' | 'closed'

/**
 * Zero-dependency exit-animation presence hook.
 * Keeps modals/menus/drawers mounted just long enough for their GPU closing animation
 * to complete (default 190ms), then cleanly unmounts them to 0 DOM nodes & 0 idle RAM.
 */
export function usePresence(
  open: boolean,
  exitDurationMs = 190
): { present: boolean; phase: PresencePhase } {
  const [present, setPresent] = useState(open)
  const [phase, setPhase] = useState<PresencePhase>(open ? 'open' : 'closed')

  useEffect(() => {
    if (open) {
      setPresent(true)
      setPhase('entering')
      const raf = requestAnimationFrame(() => {
        setPhase('open')
      })
      return () => cancelAnimationFrame(raf)
    }

    if (!present) {
      setPhase('closed')
      return
    }

    setPhase('closing')
    const timer = setTimeout(() => {
      setPresent(false)
      setPhase('closed')
    }, exitDurationMs)
    return () => clearTimeout(timer)
  }, [open, present, exitDurationMs])

  return { present, phase }
}
