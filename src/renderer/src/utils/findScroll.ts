/**
 * Scoped inner-first scroll engine for in-note search matches.
 * Scrolls inner scrollable containers (clamped code blocks, horizontal code <pre>, wide tables)
 * first, and leaves the outer document viewport untouched whenever the revealed match is already
 * comfortably visible on screen.
 */

export interface RectBox {
  top: number
  bottom: number
  left: number
  right: number
  width: number
  height: number
}

export interface InnerScrollInput {
  matchRect: RectBox
  containerRect: RectBox
  scrollTop: number
  scrollLeft: number
  scrollHeight: number
  clientHeight: number
  scrollWidth: number
  clientWidth: number
  canScrollY: boolean
  canScrollX: boolean
  scaleX?: number
  scaleY?: number
  stickyLeftInset?: number
}

export interface InnerScrollOutput {
  nextScrollTop: number
  nextScrollLeft: number
  scrolledY: boolean
  scrolledX: boolean
  adjustedMatchRect: RectBox
}

export interface OuterScrollInput {
  matchRect: RectBox
  outerRect: RectBox
  scrollTop: number
  scrollHeight: number
  clientHeight: number
  topClearance: number
  bottomMargin?: number
}

export interface OuterScrollOutput {
  shouldScroll: boolean
  nextScrollTop: number
}

function clamp(value: number, min: number, max: number): number {
  if (max <= min) return min
  return Math.max(min, Math.min(max, value))
}

function sanitizeScale(scale?: number): number {
  if (typeof scale !== 'number' || !Number.isFinite(scale) || scale <= 0.1 || scale > 5) {
    return 1
  }
  return scale
}

function toRectBox(rect: Pick<DOMRectReadOnly, 'top' | 'bottom' | 'left' | 'right' | 'width' | 'height'>): RectBox {
  return {
    top: rect.top,
    bottom: rect.bottom,
    left: rect.left,
    right: rect.right,
    width: rect.width,
    height: rect.height
  }
}

export function computeInnerScrollTarget(input: InnerScrollInput): InnerScrollOutput {
  const {
    matchRect,
    containerRect,
    scrollTop,
    scrollLeft,
    scrollHeight,
    clientHeight,
    scrollWidth,
    clientWidth,
    canScrollY,
    canScrollX,
    stickyLeftInset = 0
  } = input

  const sx = sanitizeScale(input.scaleX)
  const sy = sanitizeScale(input.scaleY)

  let nextScrollTop = scrollTop
  let nextScrollLeft = scrollLeft
  let appliedVisualDeltaY = 0
  let appliedVisualDeltaX = 0

  if (canScrollY && scrollHeight > clientHeight + 1) {
    const maxScrollTop = Math.max(0, scrollHeight - clientHeight)
    const padY = Math.min(40, Math.max(16, containerRect.height * 0.15))
    const safeTop = containerRect.top + padY
    const safeBottom = containerRect.bottom - padY
    if (matchRect.top < safeTop || matchRect.bottom > safeBottom) {
      const targetVisualTop = Math.max(
        safeTop,
        containerRect.top + containerRect.height * 0.42 - matchRect.height / 2
      )
      const deltaCssY = (matchRect.top - targetVisualTop) / sy
      nextScrollTop = clamp(scrollTop + deltaCssY, 0, maxScrollTop)
      appliedVisualDeltaY = (nextScrollTop - scrollTop) * sy
    }
  }

  if (canScrollX && scrollWidth > clientWidth + 1) {
    const maxScrollLeft = Math.max(0, scrollWidth - clientWidth)
    const insetL = clamp(stickyLeftInset, 0, Math.max(0, containerRect.width * 0.45))
    const usableW = Math.max(24, containerRect.width - insetL)
    const padX = Math.min(28, Math.max(10, usableW * 0.08))
    const safeLeft = containerRect.left + insetL + padX
    const safeRight = containerRect.right - padX
    if (matchRect.left < safeLeft || matchRect.right > safeRight) {
      const targetVisualLeft = containerRect.left + insetL + Math.max(padX, usableW * 0.28)
      const deltaCssX = (matchRect.left - targetVisualLeft) / sx
      nextScrollLeft = clamp(scrollLeft + deltaCssX, 0, maxScrollLeft)
      appliedVisualDeltaX = (nextScrollLeft - scrollLeft) * sx
    }
  }

  const scrolledY = Math.abs(nextScrollTop - scrollTop) >= 0.5
  const scrolledX = Math.abs(nextScrollLeft - scrollLeft) >= 0.5

  return {
    nextScrollTop,
    nextScrollLeft,
    scrolledY,
    scrolledX,
    adjustedMatchRect: {
      top: matchRect.top - appliedVisualDeltaY,
      bottom: matchRect.bottom - appliedVisualDeltaY,
      left: matchRect.left - appliedVisualDeltaX,
      right: matchRect.right - appliedVisualDeltaX,
      width: matchRect.width,
      height: matchRect.height
    }
  }
}

export function computeOuterScrollTarget(input: OuterScrollInput): OuterScrollOutput {
  const {
    matchRect,
    outerRect,
    scrollTop,
    scrollHeight,
    clientHeight,
    topClearance,
    bottomMargin
  } = input

  const maxScrollTop = Math.max(0, scrollHeight - clientHeight)
  const resolvedTopClearance = Math.max(16, topClearance)
  const resolvedBottomMargin = Math.max(24, bottomMargin ?? Math.min(48, outerRect.height * 0.12))
  const safeTop = outerRect.top + resolvedTopClearance
  const safeBottom = outerRect.bottom - resolvedBottomMargin

  if (matchRect.top >= safeTop && matchRect.bottom <= safeBottom) {
    return { shouldScroll: false, nextScrollTop: scrollTop }
  }

  const idealTop = outerRect.top + Math.max(resolvedTopClearance + 16, outerRect.height * 0.36)
  const nextScrollTop = clamp(scrollTop + (matchRect.top - idealTop), 0, maxScrollTop)
  return {
    shouldScroll: Math.abs(nextScrollTop - scrollTop) >= 1,
    nextScrollTop
  }
}

function isScrollableOverflow(overflow: string): boolean {
  return overflow === 'auto' || overflow === 'scroll' || overflow === 'overlay'
}

function collectInnerScrollContainers(matchEl: HTMLElement, outer: HTMLElement): HTMLElement[] {
  const containers: HTMLElement[] = []
  let node: HTMLElement | null = matchEl.parentElement
  while (node && node !== outer) {
    if (node instanceof HTMLDetailsElement && !node.open) {
      node.open = true
    }
    const style = window.getComputedStyle(node)
    const canY = node.scrollHeight > node.clientHeight + 1 && isScrollableOverflow(style.overflowY)
    const canX = node.scrollWidth > node.clientWidth + 1 && isScrollableOverflow(style.overflowX)
    if (canY || canX) {
      containers.push(node)
    }
    node = node.parentElement
  }
  return containers
}

export function scrollFindMatchIntoView(params: {
  outer: HTMLElement
  matchEl: HTMLElement | null
  fallbackCoords?: { top: number; bottom: number; left: number; right: number } | null
  findBarEl?: HTMLElement | null
  reducedMotion?: boolean
}): { scrolledInner: boolean; scrolledOuter: boolean } {
  const { outer, matchEl, fallbackCoords, findBarEl, reducedMotion = false } = params
  let scrolledInner = false

  // 1. Scroll inner scrollable containers (e.g. clamped code blocks, wide <pre>, wide tables) first.
  if (matchEl && outer.contains(matchEl)) {
    const innerContainers = collectInnerScrollContainers(matchEl, outer)
    for (const scroller of innerContainers) {
      const mRect = toRectBox(matchEl.getBoundingClientRect())
      if (mRect.width === 0 && mRect.height === 0) break
      const cRect = toRectBox(scroller.getBoundingClientRect())
      const style = window.getComputedStyle(scroller)
      const canScrollY =
        scroller.scrollHeight > scroller.clientHeight + 1 && isScrollableOverflow(style.overflowY)
      const canScrollX =
        scroller.scrollWidth > scroller.clientWidth + 1 && isScrollableOverflow(style.overflowX)
      const scaleX = scroller.offsetWidth > 0 ? cRect.width / scroller.offsetWidth : 1
      const scaleY = scroller.offsetHeight > 0 ? cRect.height / scroller.offsetHeight : 1
      const stickyGutter = scroller.querySelector<HTMLElement>(':scope > .mv-rich-code-gutter')
      const stickyLeftInset = stickyGutter ? stickyGutter.getBoundingClientRect().width : 0

      const res = computeInnerScrollTarget({
        matchRect: mRect,
        containerRect: cRect,
        scrollTop: scroller.scrollTop,
        scrollLeft: scroller.scrollLeft,
        scrollHeight: scroller.scrollHeight,
        clientHeight: scroller.clientHeight,
        scrollWidth: scroller.scrollWidth,
        clientWidth: scroller.clientWidth,
        canScrollY,
        canScrollX,
        scaleX,
        scaleY,
        stickyLeftInset
      })

      if (res.scrolledY) {
        scroller.scrollTop = res.nextScrollTop
        scrolledInner = true
      }
      if (res.scrolledX) {
        scroller.scrollLeft = res.nextScrollLeft
        scrolledInner = true
      }
    }
  }

  // 2. Measure the revealed match position relative to the outer document viewport.
  let finalMatchRect: RectBox | null = null
  if (matchEl && outer.contains(matchEl)) {
    const rect = toRectBox(matchEl.getBoundingClientRect())
    if (rect.width > 0 || rect.height > 0) {
      finalMatchRect = rect
    }
  }
  if (!finalMatchRect && fallbackCoords) {
    finalMatchRect = {
      top: fallbackCoords.top,
      bottom: fallbackCoords.bottom,
      left: fallbackCoords.left,
      right: fallbackCoords.right,
      width: Math.max(1, fallbackCoords.right - fallbackCoords.left),
      height: Math.max(16, fallbackCoords.bottom - fallbackCoords.top)
    }
  }
  if (!finalMatchRect) {
    return { scrolledInner, scrolledOuter: false }
  }

  const outerRect = toRectBox(outer.getBoundingClientRect())
  let topClearance = 24
  if (findBarEl) {
    const barRect = findBarEl.getBoundingClientRect()
    const overlapsFindBarX =
      barRect.width > 0 && finalMatchRect.right >= barRect.left - 8 && finalMatchRect.left <= barRect.right + 8
    if (barRect.height > 0 && overlapsFindBarX) {
      topClearance = Math.max(24, barRect.bottom - outerRect.top + 14)
    }
  }

  const outerDecision = computeOuterScrollTarget({
    matchRect: finalMatchRect,
    outerRect,
    scrollTop: outer.scrollTop,
    scrollHeight: outer.scrollHeight,
    clientHeight: outer.clientHeight,
    topClearance
  })

  if (outerDecision.shouldScroll) {
    outer.scrollTo({
      top: outerDecision.nextScrollTop,
      behavior: reducedMotion ? 'instant' : 'smooth'
    })
    return { scrolledInner, scrolledOuter: true }
  }

  return { scrolledInner, scrolledOuter: false }
}
