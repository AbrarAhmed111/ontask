'use client'

import { PointerEvent as ReactPointerEvent, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { formatDay, workspaceToday } from '@/lib/dailyUpdates'
import type { Delay } from '@/lib/planning/delays'
import { addDays, dragged, placeIn, spanOf } from '@/lib/planning/gantt'
import type { WorkspaceTask } from '@/types/workspace'

const DAYS = 42
const STEP = 14

type Dates = { startOn: string | null; dueOn: string | null }

const isOver = (task: WorkspaceTask) =>
  task.status === 'completed' || task.status === 'skipped'
const percent = (days: number) => `${(days / DAYS) * 100}%`
const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay()

// Six weeks at a time, a row per task, grouped by Goal. A bar can be dragged to
// other days, and by its right end made longer or shorter. Behind one that will
// be late is how late.
export function TaskTimeline({
  tasks,
  goals,
  delays,
  nameOfTask,
  timeZone,
  now,
  canMove,
  onMove,
  onOpen,
}: {
  tasks: WorkspaceTask[]
  goals: { id: string; name: string }[]
  delays: ReadonlyMap<string, Delay>
  nameOfTask: (id: string) => string | undefined
  timeZone: string
  now: number
  canMove: (task: WorkspaceTask) => boolean
  onMove: (task: WorkspaceTask, dates: Dates) => void
  onOpen: (taskId: string) => void
}) {
  const today = workspaceToday(timeZone, new Date(now))
  // The Monday of this week, and how far from it the person looked.
  const monday = addDays(today, -((weekday(today) + 6) % 7))
  const [offset, setOffset] = useState(0)
  const first = addDays(monday, offset)
  const days = Array.from({ length: DAYS }, (_, n) => addDays(first, n))

  const planned = tasks.filter(task => spanOf(task))
  const undated = tasks.filter(task => !spanOf(task) && !isOver(task)).length
  const groups = [
    ...goals.map(goal => ({
      key: goal.id,
      name: goal.name,
      rows: planned.filter(task => task.goalId === goal.id),
    })),
    {
      key: 'none',
      name: 'Outside Goals',
      rows: planned.filter(task => !goals.some(g => g.id === task.goalId)),
    },
  ]
    .map(group => ({
      ...group,
      rows: group.rows
        .filter(task => {
          const span = spanOf(task)!
          const delay = delays.get(task.id)
          return placeIn(
            { from: span.from, to: delay?.expectedOn ?? span.to },
            first,
            DAYS,
          )
        })
        .sort((a, b) => spanOf(a)!.from.localeCompare(spanOf(b)!.from)),
    }))
    .filter(group => group.rows.length > 0)
  const todayAt = placeIn({ from: today, to: today }, first, DAYS)

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p aria-live="polite" className="text-sm font-bold text-ink">
          {formatDay(first)} to {formatDay(days[DAYS - 1])}
        </p>
        <div className="flex items-center gap-1">
          <Button
            variant="secondary"
            aria-label="Two weeks earlier"
            onClick={() => setOffset(current => current - STEP)}
          >
            <ChevronLeft size={14} />
          </Button>
          <Button variant="secondary" onClick={() => setOffset(0)}>
            Today
          </Button>
          <Button
            variant="secondary"
            aria-label="Two weeks later"
            onClick={() => setOffset(current => current + STEP)}
          >
            <ChevronRight size={14} />
          </Button>
        </div>
      </div>
      {groups.length === 0 ? (
        <EmptyState title="Nothing planned in these weeks">
          Give a task a start or a due date to see it here.
        </EmptyState>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-line bg-panel">
          <div className="relative min-w-[760px]">
            <div className="flex border-b border-line">
              <span className="w-56 shrink-0 px-4 py-2 text-xs font-semibold text-muted">
                Task
              </span>
              <div aria-hidden className="relative h-9 flex-1">
                {days.map(
                  (day, n) =>
                    weekday(day) === 1 && (
                      <span
                        key={day}
                        className="absolute inset-y-0 flex items-center whitespace-nowrap border-l border-line pl-1.5 text-xs font-semibold text-muted"
                        style={{ left: percent(n) }}
                      >
                        {formatDay(day).replace(/,? \d{4}$/, '')}
                      </span>
                    ),
                )}
              </div>
            </div>
            {groups.map(group => (
              <section key={group.key} aria-label={group.name}>
                <h3 className="border-b border-line/70 bg-slate-50 px-4 py-1.5 text-xs font-bold text-ink">
                  {group.name}
                </h3>
                <ul>
                  {group.rows.map(task => {
                    const delay = delays.get(task.id)
                    const waitsFor =
                      delay?.becauseOf && nameOfTask(delay.becauseOf)
                    return (
                      <li
                        key={task.id}
                        className="flex border-b border-line/50 last:border-b-0"
                      >
                        <button
                          type="button"
                          onClick={() => onOpen(task.id)}
                          title={task.name}
                          className="w-56 shrink-0 px-4 py-1.5 text-left"
                        >
                          <span
                            className={`block truncate text-xs font-semibold ${isOver(task) ? 'text-muted line-through' : 'text-ink'}`}
                          >
                            {task.name}
                          </span>
                          {delay && (
                            <span className="block truncate text-tiny text-coral">
                              {delay.days} day{delay.days === 1 ? '' : 's'} late
                              {waitsFor && `, waits for ${waitsFor}`}
                            </span>
                          )}
                        </button>
                        <div className="relative flex-1">
                          {days.map(
                            (day, n) =>
                              weekday(day) === 1 && (
                                <span
                                  key={day}
                                  aria-hidden
                                  className="absolute inset-y-0 border-l border-line/50"
                                  style={{ left: percent(n) }}
                                />
                              ),
                          )}
                          <Bar
                            task={task}
                            delay={delay}
                            first={first}
                            movable={!isOver(task) && canMove(task)}
                            onMove={onMove}
                            onOpen={onOpen}
                          />
                        </div>
                      </li>
                    )
                  })}
                </ul>
              </section>
            ))}
            {todayAt && (
              <div
                aria-hidden
                className="pointer-events-none absolute inset-y-0 left-56 right-0"
              >
                <span
                  className="absolute inset-y-0 w-px bg-coral"
                  style={{ left: percent(todayAt.left + 0.5) }}
                />
              </div>
            )}
          </div>
        </div>
      )}
      {undated > 0 && (
        <p className="mt-3 text-xs text-muted">
          {undated} open task{undated === 1 ? ' has' : 's have'} no dates and{' '}
          {undated === 1 ? 'is' : 'are'} not shown.
        </p>
      )}
    </div>
  )
}

function Bar({
  task,
  delay,
  first,
  movable,
  onMove,
  onOpen,
}: {
  task: WorkspaceTask
  delay: Delay | undefined
  first: string
  movable: boolean
  onMove: (task: WorkspaceTask, dates: Dates) => void
  onOpen: (taskId: string) => void
}) {
  const [drag, setDrag] = useState<{
    part: 'whole' | 'end'
    by: number
  } | null>(null)
  const from = useRef({ x: 0, dayWidth: 1 })
  // A drag ends with a click on the bar; that one opens nothing.
  const moved = useRef(false)

  const dates = drag ? dragged(task, drag.by, drag.part) : task
  const span = spanOf(dates)
  const place = span && placeIn(span, first, DAYS)
  const tail =
    span && delay && delay.expectedOn > span.to
      ? placeIn(
          { from: addDays(span.to, 1), to: delay.expectedOn },
          first,
          DAYS,
        )
      : null

  const begin = (part: 'whole' | 'end') => (event: ReactPointerEvent) => {
    if (!movable || event.button !== 0) return
    event.stopPropagation()
    const track = (event.currentTarget as HTMLElement).closest(
      '[data-bar]',
    )?.parentElement
    from.current = {
      x: event.clientX,
      dayWidth: (track?.getBoundingClientRect().width ?? DAYS) / DAYS,
    }
    moved.current = false
    event.currentTarget.setPointerCapture(event.pointerId)
    setDrag({ part, by: 0 })
  }
  const follow = (event: ReactPointerEvent) => {
    if (!drag) return
    const by = Math.round(
      (event.clientX - from.current.x) / from.current.dayWidth,
    )
    if (by !== 0) moved.current = true
    if (by !== drag.by) setDrag({ ...drag, by })
  }
  const drop = () => {
    if (drag && drag.by !== 0) onMove(task, dragged(task, drag.by, drag.part))
    setDrag(null)
  }
  const handlers = (part: 'whole' | 'end') => ({
    onPointerDown: begin(part),
    onPointerMove: follow,
    onPointerUp: drop,
    onPointerCancel: () => setDrag(null),
  })

  return (
    <>
      {place && span && (
        <div
          data-bar
          className="group absolute inset-y-1.5 flex"
          style={{ left: percent(place.left), width: percent(place.width) }}
        >
          <button
            type="button"
            {...handlers('whole')}
            aria-label={`${task.name}, ${formatDay(span.from)} to ${formatDay(span.to)}`}
            title={`${formatDay(span.from)} to ${formatDay(span.to)}${movable ? '. Drag it, or use the arrow keys, to move it.' : ''}`}
            onClick={() => {
              if (!moved.current) onOpen(task.id)
              moved.current = false
            }}
            onKeyDown={event => {
              if (!movable) return
              const by =
                event.key === 'ArrowRight'
                  ? 1
                  : event.key === 'ArrowLeft'
                    ? -1
                    : 0
              if (!by) return
              event.preventDefault()
              onMove(task, dragged(task, by, 'whole'))
            }}
            className={`h-full min-w-0 flex-1 touch-pan-y rounded-md ${movable ? 'cursor-grab active:cursor-grabbing' : ''} ${
              isOver(task)
                ? 'bg-slate-300'
                : task.status === 'blocked'
                  ? 'bg-coral'
                  : 'bg-[var(--ws-accent,#375b4b)]'
            }`}
          />
          {movable && (
            <span
              aria-hidden
              {...handlers('end')}
              className="absolute -right-1 inset-y-0 w-2.5 cursor-ew-resize touch-none rounded-md opacity-0 transition group-hover:opacity-100 group-hover:bg-ink/40"
            />
          )}
        </div>
      )}
      {tail && !drag && (
        <span
          aria-hidden
          className="absolute inset-y-2.5 rounded-r-md border border-l-0 border-dashed border-coral bg-coral/10"
          style={{ left: percent(tail.left), width: percent(tail.width) }}
        />
      )}
    </>
  )
}
