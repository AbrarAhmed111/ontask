import { RefObject, useEffect } from 'react'

// How far an element has been scrolled, 0 to 1.
// 'leave': from its top at the top of the screen until it is gone.
// 'pin':   while its sticky child is held in place.
// 'pass':  from coming in at the bottom until its middle is in the middle.
export type ScrollRange = 'leave' | 'pin' | 'pass'

export function scrollProgress(
  range: ScrollRange,
  top: number,
  height: number,
  screen: number,
): number {
  const progress =
    range === 'leave'
      ? -top / height
      : range === 'pin'
        ? -top / Math.max(1, height - screen)
        : (screen - top) / ((screen + height) / 2)
  return Math.min(1, Math.max(0, progress))
}

// Written to the element as `--p`, so scrolling moves things in CSS and renders
// nothing. `onChange` is for what CSS can't do.
export function useScrollProgress(
  ref: RefObject<HTMLElement | null>,
  range: ScrollRange,
  onChange?: (progress: number) => void,
) {
  useEffect(() => {
    const element = ref.current
    if (!element) return
    // The styles then show how everything ends up.
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      onChange?.(1)
      return
    }
    let frame = 0
    const update = () => {
      frame = 0
      const { top, height } = element.getBoundingClientRect()
      const progress = scrollProgress(range, top, height, window.innerHeight)
      element.style.setProperty('--p', progress.toFixed(4))
      onChange?.(progress)
    }
    const queue = () => {
      if (!frame) frame = window.requestAnimationFrame(update)
    }
    update()
    window.addEventListener('scroll', queue, { passive: true })
    window.addEventListener('resize', queue)
    return () => {
      window.cancelAnimationFrame(frame)
      window.removeEventListener('scroll', queue)
      window.removeEventListener('resize', queue)
    }
  }, [ref, range, onChange])
}
