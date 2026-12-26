'use client'

import { RefObject, useLayoutEffect, useRef } from 'react'

// Lets the rows of a list glide to their new places when their order changes,
// such as a conversation that moves up because somebody wrote. `order` is the
// ids in it; each row carries its own as `data-row`. A list that shows something
// else altogether (`view`) is simply there.
export function useListMotion(
  list: RefObject<HTMLElement | null>,
  order: string,
  view: string,
) {
  const places = useRef(new Map<string, number>())
  const lastView = useRef(view)
  useLayoutEffect(() => {
    const isSame = lastView.current === view
    lastView.current = view
    const isCalm = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const next = new Map<string, number>()
    for (const row of list.current?.querySelectorAll<HTMLElement>(
      '[data-row]',
    ) ?? []) {
      const id = row.dataset.row!
      // Not the place on screen: that changes with scrolling too.
      const top = row.offsetTop
      const before = places.current.get(id)
      next.set(id, top)
      if (isSame && !isCalm && before !== undefined && before !== top)
        row.animate(
          [
            { transform: `translateY(${before - top}px)` },
            { transform: 'translateY(0)' },
          ],
          { duration: 240, easing: 'cubic-bezier(0.2, 0, 0, 1)' },
        )
    }
    places.current = next
  }, [list, order, view])
}
