interface Size {
  width: number
  height: number
}

export interface GuideRect extends Size {
  left: number
  top: number
}

type GuideSide = 'below' | 'above' | 'right' | 'left'

export interface GuidePosition {
  left: number
  top: number
  side?: GuideSide
  arrowOffset?: number
}

const VIEWPORT_MARGIN = 12
const TARGET_GAP = 13

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(min, max), Math.max(min, value))
}

export function positionPageGuide(target: GuideRect | null, card: Size, viewport: Size): GuidePosition {
  const min = VIEWPORT_MARGIN
  const maxLeft = viewport.width - card.width - min
  const maxTop = viewport.height - card.height - min
  if (!target) {
    return {
      left: clamp((viewport.width - card.width) / 2, min, maxLeft),
      top: clamp((viewport.height - card.height) / 2, min, maxTop)
    }
  }

  const targetRight = target.left + target.width
  const targetBottom = target.top + target.height
  const targetMiddleX = target.left + target.width / 2
  const targetMiddleY = target.top + target.height / 2
  const centerLeft = clamp(targetMiddleX - card.width / 2, min, maxLeft)
  const centerTop = clamp(targetMiddleY - card.height / 2, min, maxTop)
  const candidates: Array<GuidePosition & { side: GuideSide }> = [
    { side: 'below', left: centerLeft, top: targetBottom + TARGET_GAP },
    { side: 'above', left: centerLeft, top: target.top - card.height - TARGET_GAP },
    { side: 'right', left: targetRight + TARGET_GAP, top: centerTop },
    { side: 'left', left: target.left - card.width - TARGET_GAP, top: centerTop }
  ]

  const besideTarget = candidates.find(({ left, top }) => left >= min && left <= maxLeft && top >= min && top <= maxTop)
  if (besideTarget) {
    const vertical = besideTarget.side === 'above' || besideTarget.side === 'below'
    const pointer = vertical ? targetMiddleX - besideTarget.left : targetMiddleY - besideTarget.top
    return { ...besideTarget, arrowOffset: clamp(pointer, 18, (vertical ? card.width : card.height) - 18) }
  }

  // On a short or narrow window, use the position that obscures the least of the target.
  let best: GuidePosition = { left: centerLeft, top: centerTop }
  let smallestOverlap = Infinity
  for (const candidate of candidates) {
    const left = clamp(candidate.left, min, maxLeft)
    const top = clamp(candidate.top, min, maxTop)
    const overlapWidth = Math.max(0, Math.min(left + card.width, targetRight) - Math.max(left, target.left))
    const overlapHeight = Math.max(0, Math.min(top + card.height, targetBottom) - Math.max(top, target.top))
    const overlap = overlapWidth * overlapHeight
    if (overlap < smallestOverlap) {
      smallestOverlap = overlap
      best = { left, top }
    }
  }
  return best
}
