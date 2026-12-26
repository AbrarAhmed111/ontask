import { RefObject, TouchEvent, useRef } from 'react'

const CLOSE_AFTER = 110
const FLICK = 0.6 // px per ms

// Whether letting go here closes the sheet: far enough, or a quick flick down.
export const closesSheet = (distance: number, ms: number) =>
  distance > CLOSE_AFTER ||
  (distance > 24 && distance / Math.max(ms, 1) > FLICK)

// Dragging a sheet down by its top. Spread the result on the part to drag by,
// which must not scroll (`touch-none`).
export function useSheetDrag(
  sheet: RefObject<HTMLElement | null>,
  onClose: () => void,
) {
  const start = useRef<{ y: number; at: number } | null>(null)
  const settle = () => {
    start.current = null
    const element = sheet.current
    if (!element) return
    element.style.transition = 'transform 200ms ease-out'
    element.style.transform = ''
  }
  return {
    onTouchStart: (event: TouchEvent) => {
      start.current =
        event.touches.length === 1
          ? { y: event.touches[0].clientY, at: event.timeStamp }
          : null
    },
    onTouchMove: (event: TouchEvent) => {
      const element = sheet.current
      if (!start.current || !element) return
      const distance = Math.max(0, event.touches[0].clientY - start.current.y)
      element.style.transition = 'none'
      element.style.transform = distance ? `translateY(${distance}px)` : ''
    },
    onTouchEnd: (event: TouchEvent) => {
      if (!start.current) return
      const distance = event.changedTouches[0].clientY - start.current.y
      const closes = closesSheet(distance, event.timeStamp - start.current.at)
      // Put back in any case: what opened it may decide to keep it.
      settle()
      if (closes) onClose()
    },
    onTouchCancel: settle,
  }
}
