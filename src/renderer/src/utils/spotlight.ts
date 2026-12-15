// Passive scroll guards for lists, menus and tooltips. No per-pointer work.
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
