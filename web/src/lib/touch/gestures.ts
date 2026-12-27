// What a finger did, worked out from numbers alone. The hooks and components
// that listen to it are useSideSwipe, SwipeRow and PullToRefresh.

// More than this and the finger is going somewhere.
const STILL = 10
// Phones use the sides of the screen for Back.
export const SCREEN_EDGE = 24
export const HOLD_MS = 450

export type Direction = 'left' | 'right' | 'up' | 'down'

// null while it is still too early to say. Anything not clearly sideways is
// scrolling.
export function directionOf(x: number, y: number): Direction | null {
  if (Math.hypot(x, y) < STILL) return null
  if (Math.abs(x) > Math.abs(y) * 1.5) return x > 0 ? 'right' : 'left'
  return y > 0 ? 'down' : 'up'
}

export const isAtScreenEdge = (x: number, screenWidth: number) =>
  x < SCREEN_EDGE || x > screenWidth - SCREEN_EDGE

// ── a row pulled sideways ───────────────────────────────────────────────────

// Pulled this far to the right, letting go does it.
export const RUN_AT = 88
const FURTHEST = 128
const FLICK = 0.5 // px per ms

// Where the row is, for where the finger is.
export function rowOffset(
  wanted: number,
  { canRun, actionsWidth }: { canRun: boolean; actionsWidth: number },
): number {
  const right = canRun ? FURTHEST : 0
  const left = actionsWidth > 0 ? actionsWidth + 24 : 0
  // Plus 0, because -0 is not 0.
  return Math.max(-left, Math.min(right, wanted)) + 0
}

// What letting go does. `velocity` is to the right, in px per ms. Only distance
// runs something: a quick flick is too easily meant for something else.
export function rowOutcome(
  offset: number,
  velocity: number,
  actionsWidth: number,
): 'run' | 'open' | 'close' {
  if (offset >= RUN_AT) return 'run'
  if (offset >= 0 || actionsWidth === 0) return 'close'
  if (velocity > FLICK) return 'close'
  return velocity < -FLICK || -offset >= actionsWidth / 2 ? 'open' : 'close'
}

// ── the page pulled down ────────────────────────────────────────────────────

export const REFRESH_AT = 64

// Heavier than the finger, so that it feels held back.
export const pullOffset = (distance: number) =>
  Math.max(0, Math.min(96, distance * 0.5))

// ── going through a list of pages ───────────────────────────────────────────

// The one `step` further, or null at the end.
export function neighbour<T>(all: readonly T[], current: T, step: 1 | -1) {
  return all[all.indexOf(current) + step] ?? null
}
