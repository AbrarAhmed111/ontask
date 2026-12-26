import { RefObject, useEffect, useState } from 'react'

// Counts up while `ref` is on screen. It stands still for somebody who asked for
// less motion, and in a tab nobody looks at.
export function useBeat(
  ref: RefObject<HTMLElement | null>,
  everyMs: number,
): number {
  const [beat, setBeat] = useState(0)
  useEffect(() => {
    const element = ref.current
    if (!element) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    let visible = false
    const watcher = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
    })
    watcher.observe(element)
    const timer = window.setInterval(() => {
      if (visible && !document.hidden) setBeat(current => current + 1)
    }, everyMs)
    return () => {
      watcher.disconnect()
      window.clearInterval(timer)
    }
  }, [ref, everyMs])
  return beat
}
