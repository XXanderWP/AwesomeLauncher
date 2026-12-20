export type NavDirection = 'up' | 'down' | 'left' | 'right'

export interface NavRect {
  left: number
  top: number
  width: number
  height: number
}

function center(r: NavRect): { x: number; y: number } {
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
}

/**
 * Pick the best neighbour of `current` in `direction` (TV-style spatial navigation).
 * Candidates must lie in the direction's half-plane; closer along the axis wins and
 * misalignment on the other axis is penalised (zero when the rects overlap on it).
 * Returns the index into `candidates` or -1.
 */
export function pickSpatialTarget(
  current: NavRect,
  candidates: NavRect[],
  direction: NavDirection
): number {
  const c = center(current)
  const horizontal = direction === 'left' || direction === 'right'
  let best = -1
  let bestScore = Infinity

  candidates.forEach((rect, index) => {
    const p = center(rect)
    const dx = p.x - c.x
    const dy = p.y - c.y
    const primary = horizontal
      ? direction === 'right'
        ? dx
        : -dx
      : direction === 'down'
        ? dy
        : -dy
    if (primary <= 0.5) return

    const curStart = horizontal ? current.top : current.left
    const curEnd = curStart + (horizontal ? current.height : current.width)
    const start = horizontal ? rect.top : rect.left
    const end = start + (horizontal ? rect.height : rect.width)
    const overlaps = start < curEnd && end > curStart
    const secondary = overlaps ? 0 : Math.abs(horizontal ? dy : dx)

    const score = primary + secondary * 3
    if (score < bestScore) {
      bestScore = score
      best = index
    }
  })
  return best
}

/** Map stick axes to a direction, or null inside the dead zone. */
export function stickDirection(x: number, y: number, threshold = 0.6): NavDirection | null {
  if (Math.max(Math.abs(x), Math.abs(y)) < threshold) return null
  if (Math.abs(x) > Math.abs(y)) return x > 0 ? 'right' : 'left'
  return y > 0 ? 'down' : 'up'
}
