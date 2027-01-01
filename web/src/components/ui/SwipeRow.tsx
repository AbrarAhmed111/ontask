'use client'

import {
  MouseEvent,
  ReactNode,
  TouchEvent,
  useEffect,
  useRef,
  useState,
} from 'react'
import { useIsPhone } from '@/hooks/useIsPhone'
import {
  HOLD_MS,
  RUN_AT,
  directionOf,
  isAtScreenEdge,
  rowOffset,
  rowOutcome,
} from '@/lib/touch/gestures'

export type SwipeAction = {
  label: string
  icon: ReactNode
  run: () => void
  tone?: 'accent' | 'stop' | 'plain'
}

const TONES = {
  accent: 'bg-[var(--ws-accent,#375b4b)] text-on-accent',
  stop: 'bg-coral text-on-accent',
  plain: 'bg-slate-200 text-ink',
}
const ACTION_WIDTH = 76
const SETTLE_MS = 220

type Props = {
  // Pulled to the right, letting go does this.
  start?: SwipeAction
  // Pulled to the left, these stay open beside it.
  actions?: SwipeAction[]
  onHold?: () => void
  // The corners of the row.
  className?: string
  children: ReactNode
}

// A row of a list on a phone: pulled aside, or held down. Everything it does
// must also be somewhere to be tapped. Its content needs a background of its
// own, which covers the actions. On a wider screen there is only the content.
export function SwipeRow(props: Props) {
  return useIsPhone() ? <TouchRow {...props} /> : <>{props.children}</>
}

type Touch = {
  x: number
  y: number
  // Where the row was.
  from: number
  offset: number
  way: 'side' | 'other' | null
  mayPull: boolean
  held: boolean
  last: { x: number; at: number }
  velocity: number
}

function TouchRow({
  start,
  actions = [],
  onHold,
  className = '',
  children,
}: Props) {
  const row = useRef<HTMLDivElement>(null)
  const front = useRef<HTMLDivElement>(null)
  const touch = useRef<Touch | null>(null)
  const holdTimer = useRef<number | undefined>(undefined)
  const settleTimer = useRef<number | undefined>(undefined)
  const [side, setSide] = useState<'start' | 'actions' | null>(null)
  const [isReady, setReady] = useState(false)
  const [isOpen, setOpen] = useState(false)
  const actionsWidth = actions.length * ACTION_WIDTH

  useEffect(
    () => () => {
      window.clearTimeout(holdTimer.current)
      window.clearTimeout(settleTimer.current)
    },
    [],
  )

  const moveTo = (offset: number, ms: number) => {
    if (!front.current) return
    front.current.style.transition = ms
      ? `transform ${ms}ms cubic-bezier(0.32,0.72,0,1)`
      : 'none'
    front.current.style.transform = offset ? `translateX(${offset}px)` : ''
  }
  const settle = (open: boolean) => {
    window.clearTimeout(settleTimer.current)
    moveTo(open ? -actionsWidth : 0, SETTLE_MS)
    setOpen(open)
    setReady(false)
    // What is behind it is there until it is covered.
    if (!open)
      settleTimer.current = window.setTimeout(() => setSide(null), SETTLE_MS)
  }

  // Touching anything else closes it.
  const close = useRef(() => settle(false))
  useEffect(() => {
    close.current = () => settle(false)
  })
  useEffect(() => {
    if (!isOpen) return
    const onTouch = (event: Event) => {
      if (!row.current?.contains(event.target as Node)) close.current()
    }
    document.addEventListener('touchstart', onTouch, true)
    return () => document.removeEventListener('touchstart', onTouch, true)
  }, [isOpen])

  const onTouchStart = (event: TouchEvent) => {
    window.clearTimeout(holdTimer.current)
    if (event.touches.length !== 1) {
      touch.current = null
      return settle(false)
    }
    const { clientX: x, clientY: y } = event.touches[0]
    const from = isOpen ? -actionsWidth : 0
    const now: Touch = {
      x,
      y,
      from,
      offset: from,
      way: null,
      mayPull: !isAtScreenEdge(x, window.innerWidth),
      held: false,
      last: { x, at: event.timeStamp },
      velocity: 0,
    }
    touch.current = now
    if (!onHold || isOpen) return
    holdTimer.current = window.setTimeout(() => {
      now.held = true
      navigator.vibrate?.(10)
      onHold()
    }, HOLD_MS)
  }

  const onTouchMove = (event: TouchEvent) => {
    const now = touch.current
    if (!now || now.held) return
    const { clientX, clientY } = event.touches[0]
    const x = clientX - now.x
    if (now.way === null) {
      const direction = directionOf(x, clientY - now.y)
      if (!direction) return
      window.clearTimeout(holdTimer.current)
      const isSide =
        now.mayPull &&
        ((direction === 'right' && (Boolean(start) || isOpen)) ||
          (direction === 'left' && (actionsWidth > 0 || isOpen)))
      now.way = isSide ? 'side' : 'other'
      if (!isSide) {
        if (isOpen) settle(false)
        return
      }
      window.clearTimeout(settleTimer.current)
    }
    if (now.way !== 'side') return
    const ms = event.timeStamp - now.last.at
    if (ms > 0) now.velocity = (clientX - now.last.x) / ms
    now.last = { x: clientX, at: event.timeStamp }
    now.offset = rowOffset(now.from + x, {
      canRun: Boolean(start),
      actionsWidth,
    })
    moveTo(now.offset, 0)
    setSide(now.offset > 0 ? 'start' : 'actions')
    const ready = now.offset >= RUN_AT
    if (ready && !isReady) navigator.vibrate?.(8)
    setReady(ready)
  }

  const onTouchEnd = (event: TouchEvent) => {
    window.clearTimeout(holdTimer.current)
    const now = touch.current
    touch.current = null
    if (!now) return
    // Else the finger that is lifted also presses what is under it.
    if (now.held || now.way === 'side') event.preventDefault()
    if (now.held) return
    if (now.way === 'side') {
      // Held still before it was let go.
      const velocity = event.timeStamp - now.last.at > 80 ? 0 : now.velocity
      const outcome = rowOutcome(now.offset, velocity, actionsWidth)
      settle(outcome === 'open')
      if (outcome === 'run') start?.run()
    } else if (now.way === null && isOpen) {
      event.preventDefault()
      settle(false)
    }
  }

  const onTouchCancel = () => {
    window.clearTimeout(holdTimer.current)
    const now = touch.current
    touch.current = null
    if (now?.way === 'side') settle(false)
  }

  // A finger held on a link would open the browser's own menu.
  const onContextMenu = (event: MouseEvent) => {
    if (!touch.current) return
    event.preventDefault()
    event.stopPropagation()
  }

  return (
    <div
      ref={row}
      data-swipe-row
      className={`relative overflow-hidden ${className}`}
    >
      {side === 'start' && start && (
        <div
          aria-hidden
          className={`absolute inset-0 flex items-center gap-2 pl-5 text-[13px] font-bold ${
            isReady ? TONES[start.tone ?? 'accent'] : TONES.plain
          }`}
        >
          <span
            className={`transition-transform duration-150 ${isReady ? 'scale-125' : ''}`}
          >
            {start.icon}
          </span>
          {start.label}
        </div>
      )}
      {side === 'actions' && actions.length > 0 && (
        <div className="absolute inset-y-0 right-0 flex">
          {actions.map(({ label, icon, run, tone = 'plain' }) => (
            <button
              key={label}
              type="button"
              onClick={() => {
                settle(false)
                run()
              }}
              style={{ width: ACTION_WIDTH }}
              className={`flex flex-col items-center justify-center gap-1 text-[12px] font-bold ${TONES[tone]}`}
            >
              {icon}
              {label}
            </button>
          ))}
        </div>
      )}
      <div
        ref={front}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={onTouchCancel}
        onContextMenu={onContextMenu}
        className="relative touch-pan-y select-none [-webkit-touch-callout:none] [&_a]:[-webkit-user-drag:none]"
      >
        {children}
      </div>
    </div>
  )
}
