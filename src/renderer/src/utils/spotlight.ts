/**
 * Zero-allocation, rAF-throttled delegated cursor spotlight & global scroll-activity guard.
 * - Moves `.mv-spotlight-card` radial glow purely via GPU `translate3d` (`--mv-spot-x` / `--mv-spot-y`).
 * - Stamps `data-scrolling="true"` directly on active scroll containers (0 React state / 0 re-renders)
 *   so CSS can suppress heavy hover shadow/opacity repaints while wheel/trackpad scrolling is in flight.
 */
let pendingCard: HTMLElement | null = null
let pendingX = 0
let pendingY = 0
let spotRafId: number | null = null

let cachedCard: HTMLElement | null = null
let cachedLeft = 0
let cachedTop = 0
let cachedZoom = 1
let cachedAt = 0
let suppressUntil = 0
let scrollGuardsAttached = false

const scrollIdleTimers = new WeakMap<HTMLElement, number>()

function isManagedScrollHost(el: HTMLElement): boolean {
  const cls = el.classList
  return (
    cls.contains('mv-rich-scroll') ||
    cls.contains('mv-preview-scroll') ||
    cls.contains('mv-library-list') ||
    cls.contains('mv-home-scroll') ||
    cls.contains('mv-plugin-canvas') ||
    cls.contains('mv-settings-scroll') ||
    cls.contains('cm-scroller')
  )
}

function markScrollContainerActive(target: EventTarget | null): void {
  if (!(target instanceof HTMLElement) || !isManagedScrollHost(target)) {
    return
  }
  if (target.dataset.scrolling !== 'true') {
    target.dataset.scrolling = 'true'
  }
  const existingTimer = scrollIdleTimers.get(target)
  if (existingTimer !== undefined) {
    window.clearTimeout(existingTimer)
  }
  const nextTimer = window.setTimeout(() => {
    scrollIdleTimers.delete(target)
    delete target.dataset.scrolling
  }, 150)
  scrollIdleTimers.set(target, nextTimer)
}

function pauseInteractionEffects(): void {
  suppressUntil = performance.now() + 160
  cachedCard = null
  if (spotRafId !== null) {
    window.cancelAnimationFrame(spotRafId)
    spotRafId = null
  }
}

export function attachScrollGuards(): void {
  if (scrollGuardsAttached || typeof window === 'undefined') {
    return
  }
  scrollGuardsAttached = true
  const onWheel = (): void => {
    pauseInteractionEffects()
  }
  const onScroll = (event: Event): void => {
    pauseInteractionEffects()
    markScrollContainerActive(event.target)
  }
  window.addEventListener('wheel', onWheel, { passive: true })
  window.addEventListener('scroll', onScroll, { capture: true, passive: true })
}

export function isScrollingActive(): boolean {
  return performance.now() < suppressUntil
}

if (typeof window !== 'undefined') {
  attachScrollGuards()
}

function flushSpotlight(): void {
  spotRafId = null
  const now = performance.now()
  if (now < suppressUntil) {
    return
  }
  const card = pendingCard
  if (!card || !card.isConnected) {
    pendingCard = null
    cachedCard = null
    return
  }
  if (card !== cachedCard || now - cachedAt > 240) {
    const rect = card.getBoundingClientRect()
    cachedCard = card
    cachedLeft = rect.left
    cachedTop = rect.top
    cachedZoom = card.currentCSSZoom || 1
    cachedAt = now
  }
  const x = Math.round((pendingX - cachedLeft) / cachedZoom)
  const y = Math.round((pendingY - cachedTop) / cachedZoom)
  card.style.setProperty('--mv-spot-x', `${x}px`)
  card.style.setProperty('--mv-spot-y', `${y}px`)
}

export function handleSpotlightPointerMove(event: {
  clientX: number
  clientY: number
  target: EventTarget | null
}): void {
  attachScrollGuards()
  if (performance.now() < suppressUntil) {
    return
  }
  if (!(event.target instanceof Element)) {
    return
  }
  const card = event.target.closest<HTMLElement>('.mv-spotlight-card')
  if (!card) {
    return
  }
  pendingCard = card
  pendingX = event.clientX
  pendingY = event.clientY
  if (spotRafId === null) {
    spotRafId = window.requestAnimationFrame(flushSpotlight)
  }
}
