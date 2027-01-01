'use client'

import { MouseEvent, TouchEvent, useEffect, useRef, useState } from 'react'

const HOLD_MS = 450
// More than this and the finger is going somewhere.
const STILL = 10
const SWIPE = 56
const MAX = 72

// These are moved with the finger themselves.
const isMoved = (target: EventTarget) =>
  target instanceof Element && Boolean(target.closest('input, audio, video'))

// What a finger does on a message: held down it opens the menu, pulled to the
// right it answers. Scrolling stays the browser's.
export function useTouchGestures({
  onHold,
  onSwipe,
}: {
  onHold?: () => void
  onSwipe?: () => void
}) {
  const [offset, setOffset] = useState(0)
  const start = useRef<{ x: number; y: number } | null>(null)
  const direction = useRef<'swipe' | 'other' | null>(null)
  const timer = useRef<number | null>(null)
  const held = useRef(false)

  const cancelHold = () => {
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = null
  }
  useEffect(() => cancelHold, [])

  const end = () => {
    cancelHold()
    start.current = null
    direction.current = null
    setOffset(0)
  }

  return {
    offset,
    isReady: offset >= SWIPE,
    handlers: {
      onTouchStart: (event: TouchEvent) => {
        held.current = false
        // From a panel that is drawn elsewhere: React hands it on to here.
        if (!event.currentTarget.contains(event.target as Node)) return end()
        if (event.touches.length !== 1 || isMoved(event.target)) return end()
        const { clientX: x, clientY: y } = event.touches[0]
        start.current = { x, y }
        direction.current = null
        // A link or a picture too: most of a message may be one.
        if (!onHold) return
        timer.current = window.setTimeout(() => {
          timer.current = null
          held.current = true
          navigator.vibrate?.(10)
          onHold()
        }, HOLD_MS)
      },
      onTouchMove: (event: TouchEvent) => {
        if (!start.current || held.current) return
        const x = event.touches[0].clientX - start.current.x
        const y = event.touches[0].clientY - start.current.y
        if (direction.current === null) {
          if (Math.hypot(x, y) < STILL) return
          cancelHold()
          direction.current =
            onSwipe && x > 0 && x > Math.abs(y) * 1.5 ? 'swipe' : 'other'
        }
        if (direction.current === 'swipe')
          setOffset(Math.max(0, Math.min(MAX, x)))
      },
      onTouchEnd: (event: TouchEvent) => {
        // Else the finger that is lifted presses what has just opened.
        if (held.current) event.preventDefault()
        if (offset >= SWIPE) onSwipe?.()
        end()
      },
      onTouchCancel: end,
      // A finger held on a link or a picture would open the browser's own menu.
      onContextMenu: (event: MouseEvent) => {
        if (onHold && start.current) event.preventDefault()
      },
    },
  }
}
