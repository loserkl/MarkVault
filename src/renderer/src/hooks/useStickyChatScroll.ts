import { useCallback, useEffect, useRef, useState, type RefObject, type UIEvent } from 'react'

interface UseStickyChatScrollOptions {
  /** Active scroll viewport element ref */
  scrollRef: RefObject<HTMLDivElement | null>
  /** Inner content wrapper ref observed via ResizeObserver so delayed renders (e.g. Markdown/Mermaid) stay pinned cleanly */
  contentRef: RefObject<HTMLDivElement | null>
  /** Whether a streaming response is actively appending content */
  active?: boolean
  /** Optional key that forces observer re-attachment when the active viewport swaps (e.g. drawer vs modal) */
  viewportKey?: string | number | boolean
}

const UNSTICK_DELTA_PX = 4
const BOTTOM_RESTICK_PX = 36
const SHOW_PILL_DISTANCE_PX = 96

/**
 * Eliminates streaming chat jitter and scroll-fighting across all AI conversation surfaces:
 * - Follows real DOM height changes via ResizeObserver (catching throttled Markdown/Mermaid renders)
 * - Uses instant single-rAF scrollTop assignments instead of conflicting smooth-scroll animations
 * - Never falsely unsticks when content expands rapidly; immediately unsticks when the user scrolls up
 */
export function useStickyChatScroll({
  scrollRef,
  contentRef,
  active = false,
  viewportKey
}: UseStickyChatScrollOptions) {
  const stickRef = useRef(true)
  const lastScrollTopRef = useRef(0)
  const programmaticRef = useRef(false)
  const rafIdRef = useRef(0)
  const innerRafIdRef = useRef(0)
  const smoothTimerRef = useRef(0)
  const [showScrollBottom, setShowScrollBottom] = useState(false)

  const cancelPendingScrollOps = useCallback(() => {
    if (rafIdRef.current) {
      window.cancelAnimationFrame(rafIdRef.current)
      rafIdRef.current = 0
    }
    if (innerRafIdRef.current) {
      window.cancelAnimationFrame(innerRafIdRef.current)
      innerRafIdRef.current = 0
    }
    if (smoothTimerRef.current) {
      window.clearTimeout(smoothTimerRef.current)
      smoothTimerRef.current = 0
    }
  }, [])

  const syncScrollPill = useCallback((el: HTMLDivElement) => {
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight
    const shouldShow =
      !stickRef.current &&
      distanceFromBottom > SHOW_PILL_DISTANCE_PX &&
      el.scrollHeight > el.clientHeight + SHOW_PILL_DISTANCE_PX
    setShowScrollBottom((prev) => (prev === shouldShow ? prev : shouldShow))
  }, [])

  const flushToBottom = useCallback(() => {
    if (rafIdRef.current) return
    rafIdRef.current = window.requestAnimationFrame(() => {
      rafIdRef.current = 0
      const el = scrollRef.current
      if (!el || !stickRef.current) return
      const targetTop = Math.max(0, el.scrollHeight - el.clientHeight)
      if (Math.abs(el.scrollTop - targetTop) < 1) return
      programmaticRef.current = true
      el.scrollTop = el.scrollHeight
      lastScrollTopRef.current = el.scrollTop
      if (innerRafIdRef.current) {
        window.cancelAnimationFrame(innerRafIdRef.current)
      }
      innerRafIdRef.current = window.requestAnimationFrame(() => {
        innerRafIdRef.current = 0
        programmaticRef.current = false
      })
    })
  }, [scrollRef])

  // Reset stickiness when swapping viewports / conversations
  useEffect(() => {
    stickRef.current = true
    programmaticRef.current = false
    setShowScrollBottom(false)
    if (scrollRef.current) {
      lastScrollTopRef.current = scrollRef.current.scrollTop
    }
  }, [scrollRef, viewportKey])

  // Observe real inner content height mutations (streaming tokens, throttled Markdown, Mermaid/KaTeX)
  useEffect(() => {
    const contentEl = contentRef.current
    const scrollEl = scrollRef.current
    if (!contentEl || !scrollEl) return

    lastScrollTopRef.current = scrollEl.scrollTop

    const onWheel = (e: WheelEvent) => {
      if (e.deltaY < -2 && scrollEl.scrollHeight > scrollEl.clientHeight + 4) {
        stickRef.current = false
        programmaticRef.current = false
        cancelPendingScrollOps()
        syncScrollPill(scrollEl)
      }
    }

    scrollEl.addEventListener('wheel', onWheel, { passive: true })

    if (typeof ResizeObserver === 'undefined') {
      return () => {
        scrollEl.removeEventListener('wheel', onWheel)
        cancelPendingScrollOps()
      }
    }

    const observer = new ResizeObserver(() => {
      if (stickRef.current) {
        flushToBottom()
      } else {
        syncScrollPill(scrollEl)
      }
    })
    observer.observe(contentEl)

    return () => {
      observer.disconnect()
      scrollEl.removeEventListener('wheel', onWheel)
      cancelPendingScrollOps()
    }
  }, [cancelPendingScrollOps, contentRef, flushToBottom, scrollRef, syncScrollPill, viewportKey])

  // When a new stream begins while already sticking, keep bottom aligned immediately
  useEffect(() => {
    if (active && stickRef.current) {
      flushToBottom()
    }
  }, [active, flushToBottom])

  const handleScroll = useCallback(
    (e: UIEvent<HTMLDivElement>) => {
      const el = e.currentTarget
      const currentTop = el.scrollTop
      const prevTop = lastScrollTopRef.current
      lastScrollTopRef.current = currentTop

      if (programmaticRef.current) return

      const distanceFromBottom = el.scrollHeight - currentTop - el.clientHeight
      if (distanceFromBottom <= BOTTOM_RESTICK_PX) {
        stickRef.current = true
        setShowScrollBottom(false)
        return
      }

      // Only unstick on genuine upward user scroll (never when content merely grew taller below)
      if (currentTop < prevTop - UNSTICK_DELTA_PX) {
        stickRef.current = false
      }
      syncScrollPill(el)
    },
    [syncScrollPill]
  )

  const snapToBottom = useCallback(
    (smooth = false) => {
      stickRef.current = true
      setShowScrollBottom(false)
      const el = scrollRef.current
      if (!el) return
      if (smooth) {
        cancelPendingScrollOps()
        programmaticRef.current = true
        el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
        smoothTimerRef.current = window.setTimeout(() => {
          smoothTimerRef.current = 0
          programmaticRef.current = false
          if (scrollRef.current) {
            lastScrollTopRef.current = scrollRef.current.scrollTop
          }
        }, 280)
      } else {
        flushToBottom()
      }
    },
    [cancelPendingScrollOps, flushToBottom, scrollRef]
  )

  return {
    showScrollBottom,
    handleScroll,
    snapToBottom,
    stickRef
  }
}
