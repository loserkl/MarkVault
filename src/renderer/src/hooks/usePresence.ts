import { useEffect, useRef, useState } from 'react'

export type PresencePhase = 'entering' | 'open' | 'closing' | 'closed'

/**
 * Zero-dependency exit-animation presence hook.
 * - Never flashes or replays enter animation when initially mounted with `open === true`
 * - Uses double-rAF on `false -> true` so CSS Grid / Drawer transitions reliably paint their start frame
 * - Keeps modals/menus/drawers mounted just long enough for GPU closing animation, then unmounts to 0 DOM
 */
export function usePresence(
  open: boolean,
  exitDurationMs = 190
): { present: boolean; phase: PresencePhase } {
  const [present, setPresent] = useState(open)
  const [phase, setPhase] = useState<PresencePhase>(open ? 'open' : 'closed')
  const prevOpenRef = useRef(open)
  const presentRef = useRef(present)
  presentRef.current = present

  useEffect(() => {
    const wasOpen = prevOpenRef.current
    prevOpenRef.current = open

    if (open) {
      // Already open on initial mount: stay steady without collapsing/re-expanding
      if (wasOpen && presentRef.current) {
        setPhase('open')
        return
      }
      setPresent(true)
      setPhase('entering')
      let raf2 = 0
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => {
          setPhase('open')
        })
      })
      return () => {
        cancelAnimationFrame(raf1)
        if (raf2) cancelAnimationFrame(raf2)
      }
    }

    if (!presentRef.current) {
      setPhase('closed')
      return
    }

    setPhase('closing')
    const timer = setTimeout(() => {
      setPresent(false)
      setPhase('closed')
    }, exitDurationMs)
    return () => clearTimeout(timer)
  }, [open, exitDurationMs])

  // Derive 'entering' synchronously on the very first false -> true render so SatinCollapse /
  // SatinDrawer NEVER paint Frame 1 fully open before collapsing and re-animating.
  const effectivePhase: PresencePhase =
    open && (phase === 'closed' || phase === 'closing') ? 'entering' : phase

  return { present: open || present, phase: effectivePhase }
}
