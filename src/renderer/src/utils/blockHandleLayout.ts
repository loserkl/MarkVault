export const BLOCK_HANDLE_FULL_WIDTH = 44
export const BLOCK_HANDLE_COMPACT_WIDTH = 24
export const BLOCK_HANDLE_HEIGHT = 26
export const BLOCK_HANDLE_EDGE_PAD = 4
export const BLOCK_HANDLE_FULL_GAP = 6
export const BLOCK_HANDLE_COMPACT_GAP = 4

export interface BlockHandlePlacementInput {
  blockLeft: number
  blockTop: number
  blockBottom: number
  blockHeight: number
  hostLeft: number
  hostTop: number
  hostBottom: number
  leftMarkerReserve?: number
}

export interface BlockHandlePlacement {
  visible: boolean
  compact: boolean
  left: number
  top: number
}

/**
 * Computes strictly non-overlapping viewport coordinates for the floating BlockHandle.
 * Uses full `[+ ⋮⋮]` when gutter fits, adapts to compact `[⋮⋮]` on tighter gutters/headings,
 * and hides cleanly instead of ever overlapping block text, checkboxes, or list/fold markers.
 */
export function computeBlockHandlePlacement(input: BlockHandlePlacementInput): BlockHandlePlacement {
  const minTop = input.hostTop + 6
  const maxBottom = input.hostBottom - 16
  if (input.blockBottom < minTop || input.blockTop > maxBottom) {
    return { visible: false, compact: false, left: 0, top: 0 }
  }
  const gutterLeft = input.hostLeft + BLOCK_HANDLE_EDGE_PAD
  const reservedLeft = input.blockLeft - Math.max(0, input.leftMarkerReserve ?? 0)
  const available = reservedLeft - gutterLeft

  let compact = false
  let width = BLOCK_HANDLE_FULL_WIDTH
  let gap = BLOCK_HANDLE_FULL_GAP
  if (available >= BLOCK_HANDLE_FULL_WIDTH + BLOCK_HANDLE_FULL_GAP) {
    compact = false
  } else if (available >= BLOCK_HANDLE_COMPACT_WIDTH + BLOCK_HANDLE_COMPACT_GAP) {
    compact = true
    width = BLOCK_HANDLE_COMPACT_WIDTH
    gap = BLOCK_HANDLE_COMPACT_GAP
  } else {
    return { visible: false, compact: true, left: 0, top: 0 }
  }

  const left = Math.round(reservedLeft - width - gap)
  const preferredTop =
    input.blockHeight <= 44
      ? input.blockTop + Math.max(0, (input.blockHeight - BLOCK_HANDLE_HEIGHT) / 2)
      : input.blockTop + 1
  const top = Math.round(Math.max(minTop, preferredTop))
  return { visible: true, compact, left, top }
}
