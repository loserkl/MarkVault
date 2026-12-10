/**
 * Zero-allocation, rAF-throttled delegated cursor spotlight tracker for `.mv-spotlight-card` surfaces.
 * Uses a single container pointermove listener with zero React state updates and zero idle CPU.
 */
let pendingCard: HTMLElement | null = null
let pendingX = 0
let pendingY = 0
let spotRafId: number | null = null

function flushSpotlight(): void {
  spotRafId = null
  const card = pendingCard
  if (!card || !card.isConnected) {
    pendingCard = null
    return
  }
  const rect = card.getBoundingClientRect()
  const x = Math.round(pendingX - rect.left)
  const y = Math.round(pendingY - rect.top)
  card.style.setProperty('--mv-spot-x', `${x}px`)
  card.style.setProperty('--mv-spot-y', `${y}px`)
}

export function handleSpotlightPointerMove(event: {
  clientX: number
  clientY: number
  target: EventTarget | null
}): void {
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
