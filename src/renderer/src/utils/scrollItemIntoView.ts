export interface HorizontalRevealInput {
  scrollLeft: number
  scrollWidth: number
  clientWidth: number
  stripLeft: number
  stripRight: number
  tabLeft: number
  tabRight: number
  edgeThreshold?: number
  margin?: number
}

/**
 * Compute the next horizontal scrollLeft that reveals a tab inside the strip
 * without jarring jumps when it is already comfortably visible.
 */
export function computeTabScrollLeft({
  scrollLeft,
  scrollWidth,
  clientWidth,
  stripLeft,
  stripRight,
  tabLeft,
  tabRight,
  edgeThreshold = 12,
  margin = 22
}: HorizontalRevealInput): number | null {
  if (clientWidth <= 0) return null
  const maxScroll = Math.max(0, scrollWidth - clientWidth)
  const leftOverflow = tabLeft - stripLeft
  const rightOverflow = tabRight - stripRight

  if (leftOverflow < edgeThreshold) {
    return Math.max(0, Math.min(maxScroll, scrollLeft + leftOverflow - margin))
  }
  if (rightOverflow > -edgeThreshold) {
    const desired = scrollLeft + rightOverflow + margin
    // If a tab is wider than the viewport, keep its left edge (icon + start of title) visible.
    const capAtTabStart = Math.max(0, scrollLeft + leftOverflow)
    return Math.max(0, Math.min(maxScroll, Math.min(desired, capAtTabStart)))
  }
  return null
}

/** Reveal an item without scrolling any ancestors of the supplied viewport. */
export function scrollItemIntoView(viewport: HTMLElement, item: Element): void {
  const bounds = viewport.getBoundingClientRect()
  if (!bounds.height || !viewport.offsetHeight) return

  // The dropdown or dialog may still be scaling in.
  const scale = bounds.height / viewport.offsetHeight
  const viewportTop = bounds.top + viewport.clientTop * scale
  const viewportBottom = viewportTop + viewport.clientHeight * scale
  const row = item.getBoundingClientRect()
  if (row.top < viewportTop && row.bottom <= viewportBottom) {
    viewport.scrollTop += (row.top - viewportTop) / scale
  } else if (row.bottom > viewportBottom && row.top >= viewportTop) {
    viewport.scrollTop += (row.bottom - viewportBottom) / scale
  }
}
