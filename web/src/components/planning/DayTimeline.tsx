'use client'

import {
  CSSProperties,
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
  Ref,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react'
import { Link } from '@/components/navigation/Link'
import { CalendarClock, Video } from 'lucide-react'
import { HOLD_MS } from '@/components/planning/dragAndDrop'
import {
  DAY_END,
  DEFAULT_LENGTH,
  Gesture,
  STEP,
  Span,
  TimeBlock,
  blockName,
  clock,
  dragSpan,
  layoutBlocks,
  moveSpan,
  resizeSpan,
  spanAt,
  spanText,
} from '@/lib/planning/timeline'
import { getWorkspaceTheme } from '@/lib/workspaceThemes'

const HOUR_PX = 64
const PX = HOUR_PX / 60
const HOURS = Array.from({ length: 24 }, (_, hour) => hour)
// How close to its edge a drag scrolls the timeline.
const EDGE_PX = 36

export type PlacedBlock = { block: TimeBlock; span: Span }
// An event of OnTask or a meeting from Google Calendar.
export type PlacedEvent = {
  id: string
  title: string
  // Where it is from; null for one's own.
  note: string | null
  // Where it opens. Away from OnTask, that is a new tab.
  href: string | null
  joinUrl: string | null
  span: Span
}
export type TimelineHandle = {
  // The minute under a point on the screen; null when it is somewhere else.
  minuteAt: (x: number, y: number) => number | null
  show: (span: Span) => void
}

type Draft = Span & { gesture: Gesture; id: string | null }

const at = ({ start, end }: Span): CSSProperties => ({
  top: start * PX,
  height: (end - start) * PX,
})

// The day from midnight to midnight, with the person's time blocks and events.
// Drag across empty time for a new block, a block to move it, its lower edge
// to make it longer or shorter; on a phone, hold first, so a swipe still
// scrolls. The arrow keys do the same to a focused block.
export function DayTimeline({
  blocks,
  events,
  nowMinute,
  ghost,
  onCreate,
  onChange,
  onOpen,
  onRemove,
  onScroll,
  handle,
}: {
  blocks: PlacedBlock[]
  events: PlacedEvent[]
  nowMinute: number
  // Where a new block would go: one being dropped or filled in.
  ghost: (Span & { label: string }) | null
  onCreate: (span: Span) => void
  onChange: (block: TimeBlock, span: Span) => void
  onOpen: (block: TimeBlock) => void
  onRemove: (block: TimeBlock) => void
  onScroll?: () => void
  handle?: Ref<TimelineHandle>
}) {
  const scroller = useRef<HTMLDivElement | null>(null)
  // Opens at the present, with a little of what came before.
  const opensAt = useRef(nowMinute)
  const attachScroller = useCallback((element: HTMLDivElement | null) => {
    scroller.current = element
    if (element) element.scrollTop = opensAt.current * PX - HOUR_PX * 1.5
  }, [])
  const grid = useRef<HTMLDivElement>(null)
  const hintId = useId()
  const [draft, setDraft] = useState<Draft | null>(null)
  const [said, setSaid] = useState('')
  // While a drag is on; and the click that comes at the end of one.
  const dragging = useRef(false)
  const swallowClick = useRef(false)
  const stopGesture = useRef<() => void>(() => {})

  const minuteAtY = (y: number) =>
    (y - (grid.current?.getBoundingClientRect().top ?? 0)) / PX

  useImperativeHandle(handle, () => ({
    minuteAt: (x, y) => {
      const box = scroller.current?.getBoundingClientRect()
      if (!box || x < box.left || x > box.right) return null
      return y < box.top || y > box.bottom ? null : minuteAtY(y)
    },
    show: ({ start }) =>
      scroller.current?.scrollTo({
        top: Math.max(0, start * PX - HOUR_PX),
        behavior: 'smooth',
      }),
  }))

  useEffect(() => {
    const element = grid.current
    // Has to be there before the finger lands: a listener added during a touch
    // can no longer stop the page from scrolling with it.
    const keepStill = (event: TouchEvent) => {
      if (dragging.current && event.cancelable) event.preventDefault()
    }
    element?.addEventListener('touchmove', keepStill, { passive: false })
    return () => {
      element?.removeEventListener('touchmove', keepStill)
      stopGesture.current()
    }
  }, [])

  const begin = (
    event: ReactPointerEvent,
    gesture: Gesture,
    placed?: PlacedBlock,
  ) => {
    if (event.button !== 0 || !event.isPrimary) return
    event.stopPropagation()
    stopGesture.current()
    swallowClick.current = false
    const { pointerId, clientX, clientY } = event
    // The lower edge is only ever dragged, so it needs no holding.
    const hold = event.pointerType !== 'mouse' && gesture !== 'resize'
    const origin = placed?.span ?? { start: 0, end: 0 }
    const from = minuteAtY(clientY)
    let y = clientY
    let span = origin
    let frame = 0

    const update = () => {
      span = dragSpan(gesture, origin, from, minuteAtY(y))
      setDraft({ gesture, id: placed?.block.id ?? null, ...span })
    }
    const scroll = () => {
      const area = scroller.current
      const box = area?.getBoundingClientRect()
      if (area && box) {
        // Only the way the pointer went, so that a drag that begins at an edge
        // stays where it is.
        const by =
          Math.min(0, y < clientY ? y - (box.top + EDGE_PX) : 0) +
          Math.max(0, y > clientY ? y - (box.bottom - EDGE_PX) : 0)
        if (by) {
          area.scrollTop += Math.max(-14, Math.min(14, by / 3))
          update()
        }
      }
      frame = requestAnimationFrame(scroll)
    }
    const activate = () => {
      dragging.current = true
      swallowClick.current = true
      update()
      frame = requestAnimationFrame(scroll)
    }
    const timer = hold ? window.setTimeout(activate, HOLD_MS) : 0
    const onMove = (next: PointerEvent) => {
      if (next.pointerId !== pointerId) return
      y = next.clientY
      if (dragging.current) return update()
      const far = Math.hypot(next.clientX - clientX, y - clientY)
      if (hold && far > 8) stop()
      if (!hold && far >= 4) activate()
    }
    const onUp = (next: PointerEvent) => {
      if (next.pointerId !== pointerId) return
      const done = dragging.current && next.type === 'pointerup'
      stop()
      if (!done) return
      if (!placed) onCreate(span)
      else if (span.start !== origin.start || span.end !== origin.end)
        onChange(placed.block, span)
    }
    const onKey = (next: KeyboardEvent) => {
      if (next.key !== 'Escape' || !dragging.current) return
      next.preventDefault()
      next.stopPropagation()
      stop()
    }
    const stop = () => {
      window.clearTimeout(timer)
      cancelAnimationFrame(frame)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      window.removeEventListener('keydown', onKey, true)
      dragging.current = false
      stopGesture.current = () => {}
      setDraft(null)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    window.addEventListener('keydown', onKey, true)
    stopGesture.current = stop
  }

  // True once for the click that ends a drag.
  const endedDrag = () => {
    const swallowed = swallowClick.current
    swallowClick.current = false
    return swallowed
  }

  const onKeyDown = (
    event: ReactKeyboardEvent,
    { block, span }: PlacedBlock,
  ) => {
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault()
      onRemove(block)
      return
    }
    const by = { ArrowUp: -STEP, ArrowDown: STEP }[event.key]
    if (!by) return
    event.preventDefault()
    const next = (event.shiftKey ? resizeSpan : moveSpan)(span, by)
    setSaid(`${blockName(block)}, ${spanText(next)}`)
    onChange(block, next)
    const element = event.currentTarget
    requestAnimationFrame(() => element.scrollIntoView({ block: 'nearest' }))
  }

  // A block being dragged takes its place among the others as it goes.
  const placed = useMemo(
    () =>
      blocks
        .map(item =>
          draft?.id === item.block.id
            ? { ...item, span: { start: draft.start, end: draft.end } }
            : item,
        )
        .sort((a, b) => a.span.start - b.span.start),
    [blocks, draft],
  )
  const lanes = useMemo(
    () =>
      layoutBlocks([
        ...placed.map(({ block, span }) => ({ id: block.id, ...span })),
        ...events.map(({ id, span }) => ({ id: `event-${id}`, ...span })),
      ]),
    [placed, events],
  )
  const box = (id: string, span: Span): CSSProperties => {
    const { lane, lanes: of } = lanes.get(id) ?? { lane: 0, lanes: 1 }
    return { ...at(span), left: `${(lane / of) * 100}%`, width: `${100 / of}%` }
  }
  const newBlock =
    draft && draft.id === null ? { ...draft, label: 'New block' } : ghost

  return (
    <div
      ref={attachScroller}
      onScroll={onScroll}
      role="region"
      aria-label="Your day"
      tabIndex={0}
      className="relative h-[28rem] overflow-y-auto overscroll-contain rounded-2xl border border-line bg-panel outline-none focus-visible:ring-2 focus-visible:ring-[var(--ws-accent,#375b4b)] lg:h-[calc(100vh-13rem)] lg:min-h-[24rem]"
    >
      <p id={hintId} className="sr-only">
        Up and down arrows move it by 15 minutes. With Shift, they make it
        shorter or longer. Delete removes it. Enter opens it.
      </p>
      <p aria-live="polite" className="sr-only">
        {said}
      </p>
      <div
        ref={grid}
        className="relative cursor-cell select-none [-webkit-touch-callout:none]"
        style={{ height: DAY_END * PX }}
        onPointerDown={event => begin(event, 'create')}
        onContextMenu={event => dragging.current && event.preventDefault()}
        onClick={event => {
          if (!endedDrag())
            onCreate(spanAt(minuteAtY(event.clientY), DEFAULT_LENGTH))
        }}
      >
        {HOURS.map(hour => (
          <div
            key={hour}
            aria-hidden
            className="pointer-events-none absolute inset-x-0 flex"
            style={{ top: hour * HOUR_PX }}
          >
            <span
              className={`w-14 shrink-0 pr-2 text-right text-tiny font-semibold tabular-nums text-muted ${
                hour === 0 ? 'hidden' : '-translate-y-1/2'
              }`}
            >
              {clock(hour * 60).replace(':00', '')}
            </span>
            <span
              className={`flex-1 border-t border-line ${hour === 0 ? 'hidden' : ''}`}
            />
          </div>
        ))}

        <div className="pointer-events-none absolute inset-y-0 left-14 right-2">
          <ul>
            {events.map(event => (
              <EventBox
                key={event.id}
                event={event}
                style={box(`event-${event.id}`, event.span)}
              />
            ))}
            {placed.map(item => (
              <Block
                key={item.block.id}
                item={item}
                style={box(item.block.id, item.span)}
                past={item.span.end <= nowMinute}
                moving={draft?.id === item.block.id}
                hintId={hintId}
                onPointerDown={(event, gesture) => begin(event, gesture, item)}
                onKeyDown={event => onKeyDown(event, item)}
                onOpen={() => !endedDrag() && onOpen(item.block)}
              />
            ))}
          </ul>
          {newBlock && (
            <div
              className="absolute inset-x-0 z-20 pb-px pr-1"
              style={at(newBlock)}
            >
              <div className="h-full overflow-hidden rounded-lg border-2 border-dashed border-[var(--ws-accent,#375b4b)] bg-[var(--ws-accent-soft,#e9f0ec)] px-2 text-detail font-bold leading-4 text-[var(--ws-accent,#375b4b)] opacity-90">
                <span className="block truncate">
                  {newBlock.label}, {spanText(newBlock)}
                </span>
              </div>
            </div>
          )}
        </div>

        <div
          aria-hidden
          className="pointer-events-none absolute left-12 right-0 z-10 flex -translate-y-1/2 items-center"
          style={{ top: nowMinute * PX }}
        >
          <span className="h-2 w-2 rounded-full bg-coral" />
          <span className="h-px flex-1 bg-coral" />
        </div>
      </div>
    </div>
  )
}

function EventBox({
  event: { title, note, href, joinUrl, span },
  style,
}: {
  event: PlacedEvent
  style: CSSProperties
}) {
  const label = (
    <>
      <CalendarClock
        size={11}
        aria-hidden
        className="mt-px shrink-0 text-muted"
      />
      <span className="min-w-0">
        <span className="block truncate font-bold">{title}</span>
        {span.end - span.start >= 2 * STEP && (
          <span className="block truncate text-tiny text-muted">
            {clock(span.start)}
            {note && `, ${note}`}
          </span>
        )}
      </span>
    </>
  )
  const box = {
    title: `${title}, ${spanText(span)}`,
    className: `flex h-full items-start gap-1.5 overflow-hidden rounded-lg border border-dashed border-sage bg-surface px-2 text-detail leading-[14px] text-ink outline-none transition ${
      joinUrl ? 'pr-8' : ''
    } ${href ? 'cursor-pointer hover:border-solid focus-visible:ring-2 focus-visible:ring-[var(--ws-accent,#375b4b)]' : ''}`,
  }
  return (
    <li
      className="pointer-events-auto absolute pb-px pr-1"
      style={style}
      onPointerDown={e => e.stopPropagation()}
      onClick={e => e.stopPropagation()}
    >
      {!href ? (
        <div {...box}>{label}</div>
      ) : href.startsWith('/') ? (
        <Link href={href} {...box}>
          {label}
        </Link>
      ) : (
        <a href={href} target="_blank" rel="noopener noreferrer" {...box}>
          {label}
        </a>
      )}
      {joinUrl && (
        <a
          href={joinUrl}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Join the call: ${title}`}
          title="Join call"
          className="absolute right-1.5 top-px grid h-[14px] w-6 place-items-center rounded bg-[var(--ws-accent,#375b4b)] text-on-accent transition hover:opacity-90"
        >
          <Video size={11} />
        </a>
      )}
    </li>
  )
}

function Block({
  item: { block, span },
  style,
  past,
  moving,
  hintId,
  onPointerDown,
  onKeyDown,
  onOpen,
}: {
  item: PlacedBlock
  style: CSSProperties
  past: boolean
  moving: boolean
  hintId: string
  onPointerDown: (event: ReactPointerEvent, gesture: Gesture) => void
  onKeyDown: (event: ReactKeyboardEvent) => void
  onOpen: () => void
}) {
  const name = blockName(block)
  // A quarter of an hour holds one line and nothing around it.
  const roomy = span.end - span.start >= 2 * STEP
  const theme = block.task && getWorkspaceTheme(block.task.accent)
  return (
    <li
      className={`pointer-events-auto absolute pb-px pr-1 ${moving ? 'z-20' : ''}`}
      style={style}
    >
      <button
        type="button"
        aria-label={`${name}, ${spanText(span)}`}
        aria-describedby={hintId}
        onPointerDown={event => onPointerDown(event, 'move')}
        onKeyDown={onKeyDown}
        onClick={event => {
          event.stopPropagation()
          onOpen()
        }}
        style={
          theme ? { background: theme.soft, borderColor: theme.strong } : {}
        }
        className={`flex h-full w-full flex-col overflow-hidden rounded-lg border-l-4 px-2 text-left text-detail text-ink outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-[var(--ws-accent,#375b4b)] ${
          theme
            ? ''
            : 'border-[var(--ws-accent,#375b4b)] bg-[var(--ws-accent-soft,#e9f0ec)]'
        } ${roomy ? 'py-0.5 leading-4' : 'leading-[15px]'} ${moving ? 'cursor-grabbing shadow-xl' : 'cursor-grab hover:shadow-md'} ${
          past && !moving ? 'opacity-60' : ''
        }`}
      >
        <span className="block truncate font-bold">{name}</span>
        {roomy && (
          <span className="block truncate text-tiny text-muted">
            {spanText(span)}
          </span>
        )}
      </button>
      <span
        aria-hidden
        title="Drag to change how long"
        onPointerDown={event => onPointerDown(event, 'resize')}
        onClick={event => event.stopPropagation()}
        className="absolute inset-x-0 bottom-0 h-2 cursor-ns-resize touch-none"
      />
    </li>
  )
}
