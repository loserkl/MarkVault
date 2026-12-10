/**
 * Zero-allocation, rAF-throttled delegated cursor spotlight tracker for `.mv-spotlight-card` surfaces.
 * Moves a fixed-size static radial glow purely via GPU `translate3d` (`--mv-spot-x` / `--mv-spot-y`),
 * caches the hovered card rect to avoid per-frame layout reads, and pauses during wheel/scroll.
 */
let pendingCard: HTMLElement | null = null
let pendingX = 0
let pendingY = 0
let spotRafId: number | null = null

let cachedCard: HTMLElement | null = null
let cachedLeft = 0
let cachedTop = 0
let cachedAt = 0
let suppressUntil = 0
let scrollGuardsAttached = false

function attachScrollGuards(): void {
  if (scrollGuardsAttached || typeof window === 'undefined') {
    return
  }
  scrollGuardsAttached = true
  const pauseSpotlight = (): void => {
    suppressUntil = performance.now() + 160
    cachedCard = null
    if (spotRafId !== null) {
      window.cancelAnimationFrame(spotRafId)
      spotRafId = null
    }
  }
  window.addEventListener('wheel', pauseSpotlight, { passive: true })
  window.addEventListener('scroll', pauseSpotlight, { capture: true, passive: true })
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
    cachedAt = now
  }
  const x = Math.round(pendingX - cachedLeft)
  const y = Math.round(pendingY - cachedTop)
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
