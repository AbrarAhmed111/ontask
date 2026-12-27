import { TouchEvent, useRef } from 'react'
import { directionOf, isAtScreenEdge } from '@/lib/touch/gestures'

const FAR_ENOUGH = 56

// Going to the next or the previous page of something by a swipe over it. What
// is swiped by itself in there (SwipeRow) keeps its own. Spread the result on
// an element with `touch-pan-y`.
export function useSideSwipe(onStep: (step: 1 | -1) => void) {
  const start = useRef<{ x: number; y: number } | null>(null)
  return {
    onTouchStart: (event: TouchEvent) => {
      const { clientX: x, clientY: y } = event.touches[0]
      const isOwn =
        event.target instanceof Element &&
        event.target.closest('[data-swipe-row]') !== null
      start.current =
        event.touches.length > 1 || isOwn || isAtScreenEdge(x, innerWidth)
          ? null
          : { x, y }
    },
    onTouchEnd: (event: TouchEvent) => {
      if (!start.current) return
      const x = event.changedTouches[0].clientX - start.current.x
      const y = event.changedTouches[0].clientY - start.current.y
      start.current = null
      if (Math.abs(x) < FAR_ENOUGH) return
      const direction = directionOf(x, y)
      if (direction === 'left') onStep(1)
      if (direction === 'right') onStep(-1)
    },
    onTouchCancel: () => {
      start.current = null
    },
  }
}
