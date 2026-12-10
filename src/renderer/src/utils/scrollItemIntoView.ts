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
