'use client'

import { useEffect, useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { useIsPhone } from '@/hooks/useIsPhone'
import { isOffline } from '@/lib/offline/connection'
import { resyncNow } from '@/lib/realtime/onResync'
import { showErrorToast } from '@/lib/toast'
import { REFRESH_AT, directionOf, pullOffset } from '@/lib/touch/gestures'

// Later than this, a finger that starts to move was holding something to drag.
const STARTS_WITHIN_MS = 200
const SHOWN_MS = 900

// Whether everything that scrolls around it is at its top.
function isAtTop(target: Element) {
  if (window.scrollY > 0) return false
  for (let at: Element | null = target; at; at = at.parentElement)
    if (at.scrollTop > 0) return false
  return true
}

// Not where a dialog or an open conversation is over the page.
const isCovered = () =>
  document.body.style.overflow === 'hidden' ||
  document.querySelector('[data-fills-screen]') !== null

// Pulling the page down at its top reads everything on it again. Render it once
// on a page; it is only there on a phone.
export function PullToRefresh() {
  return useIsPhone() ? <Pull /> : null
}

function Pull() {
  const mark = useRef<HTMLDivElement>(null)
  const [isRefreshing, setRefreshing] = useState(false)

  useEffect(() => {
    let start: { x: number; y: number; at: number } | null = null
    let isPulling = false
    let offset = 0
    let timer: number | undefined

    const show = (to: number, ms: number) => {
      offset = to
      if (!mark.current) return
      mark.current.style.transition = ms ? `all ${ms}ms ease-out` : 'none'
      mark.current.style.transform = `translate(-50%, ${to}px) rotate(${to * 4}deg)`
      mark.current.style.opacity = String(Math.min(1, to / REFRESH_AT))
    }
    const stop = () => {
      start = null
      isPulling = false
    }
    const onStart = (event: TouchEvent) => {
      stop()
      const target = event.target
      if (timer !== undefined || event.touches.length !== 1) return
      if (!(target instanceof Element) || isCovered() || !isAtTop(target))
        return
      if (target.closest('input, textarea, select, [contenteditable=true]'))
        return
      const { clientX: x, clientY: y } = event.touches[0]
      start = { x, y, at: event.timeStamp }
    }
    const onMove = (event: TouchEvent) => {
      if (!start) return
      const x = event.touches[0].clientX - start.x
      const y = event.touches[0].clientY - start.y
      if (!isPulling) {
        const direction = directionOf(x, y)
        if (!direction) return
        isPulling =
          direction === 'down' && event.timeStamp - start.at < STARTS_WITHIN_MS
        if (!isPulling) return stop()
      }
      show(pullOffset(y), 0)
    }
    const onEnd = (event: TouchEvent) => {
      if (!isPulling) return stop()
      stop()
      if (event.type === 'touchcancel' || offset < REFRESH_AT)
        return show(0, 200)
      if (isOffline()) {
        show(0, 200)
        showErrorToast('You are offline. What you see is the last copy.', {
          id: 'refresh',
        })
        return
      }
      navigator.vibrate?.(8)
      show(REFRESH_AT, 150)
      setRefreshing(true)
      resyncNow()
      timer = window.setTimeout(() => {
        timer = undefined
        setRefreshing(false)
        show(0, 200)
      }, SHOWN_MS)
    }

    const passive = { passive: true }
    document.addEventListener('touchstart', onStart, passive)
    document.addEventListener('touchmove', onMove, passive)
    document.addEventListener('touchend', onEnd, passive)
    document.addEventListener('touchcancel', onEnd, passive)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('touchstart', onStart)
      document.removeEventListener('touchmove', onMove)
      document.removeEventListener('touchend', onEnd)
      document.removeEventListener('touchcancel', onEnd)
    }
  }, [])

  return (
    <>
      <div
        ref={mark}
        aria-hidden
        data-pull-mark
        className="pointer-events-none fixed left-1/2 top-[env(safe-area-inset-top)] z-20 grid h-9 w-9 -translate-x-1/2 place-items-center rounded-full border border-line bg-panel text-[var(--ws-accent,#375b4b)] opacity-0 shadow-md"
      >
        <RefreshCw
          size={17}
          className={isRefreshing ? 'motion-safe:animate-spin' : ''}
        />
      </div>
      <p role="status" className="sr-only">
        {isRefreshing ? 'Refreshing' : ''}
      </p>
    </>
  )
}
