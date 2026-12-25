'use client'

import {
  ReactNode,
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import Link from 'next/link'
import {
  DragDropProvider,
  DragOverlay,
  useDraggable,
  useDroppable,
} from '@dnd-kit/react'
import {
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Plus,
  Repeat,
} from 'lucide-react'
import {
  keepInView,
  planningPlugins,
  planningSensors,
} from '@/components/planning/dragAndDrop'
import { formatTimeOfDay } from '@/lib/dailyReportWindow'
import { workspaceToday } from '@/lib/dailyUpdates'
import { eventHref, formatEventClock } from '@/lib/events'
import {
  CalendarDay,
  CalendarEvent,
  CalendarSpan,
  calendarDays,
  dayName,
  eventsOn,
  fullDay,
  monthDays,
  shiftSpan,
  spanLabel,
  weekDays,
} from '@/lib/planning/calendar'
import { describeDue } from '@/lib/tasks/planning'
import type { WorkspaceEvent, WorkspaceTask } from '@/types/workspace'

// What a day of the month view shows before "2 more"; a week shows everything.
const MONTH_LIMIT = 4

const isOver = (task: WorkspaceTask) =>
  task.status === 'completed' || task.status === 'skipped'

const CHIP_CLASS =
  'flex w-full min-w-0 items-center gap-1 rounded-md px-1.5 py-1 text-left text-[11px] font-semibold leading-4'

function taskTone(task: WorkspaceTask, timeZone: string, now: number): string {
  if (isOver(task)) return 'bg-slate-100 text-muted'
  return describeDue(task, timeZone, now)?.tone === 'overdue'
    ? 'bg-coral/10 text-coral'
    : 'bg-[var(--ws-accent-soft,#e9f0ec)] text-[var(--ws-accent,#375b4b)]'
}

function TaskLabel({ task }: { task: WorkspaceTask }) {
  return (
    <>
      {isOver(task) && (
        <Check size={11} className="shrink-0" aria-label="Done" />
      )}
      {task.dueTime && (
        <span className="shrink-0 font-normal tabular-nums">
          {formatTimeOfDay(task.dueTime)}
        </span>
      )}
      <span className="truncate">{task.name}</span>
      {task.recurrence && task.recurrence !== 'none' && (
        <Repeat size={10} className="ml-auto shrink-0" aria-label="Repeats" />
      )}
    </>
  )
}

const TaskChip = memo(function TaskChip({
  task,
  tone,
  onOpen,
}: {
  task: WorkspaceTask
  tone: string
  onOpen: (taskId: string) => void
}) {
  const over = isOver(task)
  const { ref, isDragging } = useDraggable({
    id: task.id,
    data: { label: task.name },
    // Its due date no longer means anything.
    disabled: over,
  })
  return (
    <button
      type="button"
      ref={ref}
      data-handle={task.id}
      title={task.name}
      onClick={() => onOpen(task.id)}
      className={`${CHIP_CLASS} ${tone} transition hover:brightness-95 ${
        over ? 'line-through' : 'cursor-grab'
      } ${isDragging ? 'opacity-40' : ''}`}
    >
      <TaskLabel task={task} />
    </button>
  )
})

function EventChip({
  found,
  timeZone,
}: {
  found: CalendarEvent
  timeZone: string
}) {
  const { event, at } = found
  return (
    <Link
      href={eventHref(event.workspaceSlug, event.id)}
      title={event.title}
      className={`${CHIP_CLASS} border border-line bg-surface text-ink/80 transition hover:border-sage`}
    >
      <CalendarDays size={11} className="shrink-0 text-muted" aria-hidden />
      <span className="shrink-0 font-normal tabular-nums">
        {formatEventClock(at, timeZone)}
      </span>
      <span className="truncate">{event.title}</span>
    </Link>
  )
}

function Day({
  day,
  count,
  isToday,
  outside,
  expanded,
  onExpand,
  onAdd,
  limit,
  children,
}: {
  day: string
  count: number
  isToday: boolean
  // In a month view, a day of the month before or after.
  outside: boolean
  expanded: boolean
  onExpand: () => void
  onAdd: () => void
  limit: number
  children: ReactNode[]
}) {
  const { ref, isDropTarget } = useDroppable({
    id: day,
    data: { label: fullDay(day) },
  })
  const hidden = expanded ? 0 : Math.max(0, count - limit)
  return (
    <li
      ref={ref}
      aria-label={`${fullDay(day)}, ${count === 0 ? 'nothing' : count === 1 ? '1 item' : `${count} items`}`}
      className={`group/day flex min-w-0 scroll-mt-44 gap-2 border-b border-line/70 p-2 transition-colors last:border-b-0 sm:min-h-[112px] sm:scroll-mt-28 sm:flex-col sm:gap-1 sm:border-r sm:p-1.5 sm:last:border-b sm:[&:nth-child(7n)]:border-r-0 ${
        isDropTarget ? 'ring-2 ring-inset ring-[var(--ws-accent,#375b4b)]' : ''
      } ${outside ? 'max-sm:hidden sm:bg-slate-50/60' : ''}`}
    >
      <div className="flex w-14 shrink-0 items-center gap-1.5 sm:w-auto sm:justify-between">
        <span
          aria-current={isToday ? 'date' : undefined}
          className={`grid h-6 min-w-6 place-items-center rounded-full px-1 text-[11px] font-bold tabular-nums ${
            isToday
              ? 'bg-[var(--ws-accent,#375b4b)] text-on-accent'
              : outside
                ? 'text-muted/70'
                : 'text-ink'
          }`}
        >
          {Number(day.slice(8))}
        </span>
        <span className="text-[10px] font-semibold text-muted sm:hidden">
          {dayName(day)}
        </span>
        <button
          type="button"
          onClick={onAdd}
          aria-label={`Add a task due ${fullDay(day)}`}
          title="Add a task due this day"
          className="hidden h-6 w-6 place-items-center rounded-md text-muted opacity-0 transition hover:bg-slate-100 hover:text-ink focus-visible:opacity-100 group-hover/day:opacity-100 sm:grid"
        >
          <Plus size={13} />
        </button>
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {expanded ? children : children.slice(0, limit)}
        {hidden > 0 && (
          <button
            type="button"
            onClick={onExpand}
            className="rounded-md px-1.5 py-0.5 text-left text-[10px] font-semibold text-muted transition hover:bg-slate-100 hover:text-ink"
          >
            {hidden} more
          </button>
        )}
      </div>
    </li>
  )
}

const SPANS: { id: CalendarSpan; label: string }[] = [
  { id: 'month', label: 'Month' },
  { id: 'week', label: 'Week' },
]

const ICON_BUTTON =
  'grid h-9 w-9 place-items-center rounded-lg border border-line bg-surface text-muted transition hover:border-sage hover:text-ink'

// Tasks on the day they are due, among the workspace's events. Dragging a task
// to another day changes its due date and nothing else about it.
export function TaskCalendar({
  tasks,
  events,
  timeZone,
  now,
  onMove,
  onOpen,
  onAdd,
}: {
  tasks: WorkspaceTask[]
  events: WorkspaceEvent[]
  timeZone: string
  now: number
  onMove: (task: WorkspaceTask, day: string) => void
  onOpen: (taskId: string) => void
  onAdd: (day: string) => void
}) {
  const today = workspaceToday(timeZone, new Date(now))
  // A month doesn't fit a phone, where the days are a list instead of a grid.
  const [span, setSpan] = useState<CalendarSpan>(() =>
    typeof window !== 'undefined' && window.innerWidth < 640 ? 'week' : 'month',
  )
  // Null follows today, so the page is right after midnight too.
  const [shownDay, setShownDay] = useState<string | null>(null)
  const day = shownDay ?? today
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set())
  const [draggedId, setDraggedId] = useState<string | null>(null)

  const days = useMemo(
    () => (span === 'week' ? weekDays(day) : monthDays(day)),
    [span, day],
  )
  // Working out when events repeat is the slow part; tasks change far more
  // often than events do.
  const occurrences = useMemo(
    () => eventsOn(days, events, timeZone),
    [days, events, timeZone],
  )
  const cells: CalendarDay[] = useMemo(
    () => calendarDays(days, tasks, occurrences),
    [days, tasks, occurrences],
  )
  const undated = tasks.filter(task => !task.dueOn && !isOver(task)).length
  const dragged = draggedId
    ? tasks.find(task => task.id === draggedId)
    : undefined

  // One press of an arrow key moves one day, or one week.
  const gridRef = useRef<HTMLOListElement>(null)
  const [step, setStep] = useState({ x: 160, y: 120 })
  useEffect(() => {
    const grid = gridRef.current
    if (!grid) return
    const measure = () => {
      const visible = (Array.from(grid.children) as HTMLElement[]).filter(
        cell => cell.offsetHeight > 0,
      )
      const [first, second] = visible
      if (!first || !second) return
      const below = visible.find(cell => cell.offsetTop > first.offsetTop)
      setStep({
        x: Math.max(40, second.offsetLeft - first.offsetLeft),
        y: below ? below.offsetTop - first.offsetTop : first.offsetHeight,
      })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(grid)
    return () => observer.disconnect()
  }, [days])
  const sensors = useMemo(() => planningSensors(step), [step])

  const latestOpen = useRef(onOpen)
  useEffect(() => {
    latestOpen.current = onOpen
  })
  const open = useCallback((id: string) => latestOpen.current(id), [])

  // As on the board: a moved task is drawn anew on its new day.
  const droppedId = useRef<string | null>(null)
  useEffect(() => {
    if (!droppedId.current || draggedId) return
    const chip = gridRef.current?.querySelector<HTMLElement>(
      `[data-handle="${droppedId.current}"]`,
    )
    droppedId.current = null
    if (document.activeElement === document.body)
      chip?.focus({ preventScroll: true })
  }, [cells, draggedId])

  return (
    <section aria-label="Calendar">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          aria-label={`Previous ${span}`}
          onClick={() => setShownDay(shiftSpan(day, span, -1))}
          className={ICON_BUTTON}
        >
          <ChevronLeft size={16} />
        </button>
        <button
          type="button"
          aria-label={`Next ${span}`}
          onClick={() => setShownDay(shiftSpan(day, span, 1))}
          className={ICON_BUTTON}
        >
          <ChevronRight size={16} />
        </button>
        <button
          type="button"
          onClick={() => setShownDay(null)}
          disabled={days.includes(today)}
          className="h-9 rounded-lg border border-line bg-surface px-3 text-xs font-semibold text-ink transition hover:border-sage disabled:opacity-50"
        >
          Today
        </button>
        <h3
          aria-live="polite"
          className="ml-1 text-sm font-bold tracking-tight text-ink"
        >
          {spanLabel(day, span)}
        </h3>
        {undated > 0 && (
          <p className="text-[11px] text-muted">
            {undated} open {undated === 1 ? 'task has' : 'tasks have'} no due
            date
          </p>
        )}
        <div
          role="group"
          aria-label="Show"
          className="ml-auto inline-flex rounded-lg border border-line bg-surface p-0.5"
        >
          {SPANS.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              aria-pressed={span === id}
              onClick={() => setSpan(id)}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                span === id
                  ? 'bg-[var(--ws-accent-soft,#e9f0ec)] text-[var(--ws-accent,#375b4b)]'
                  : 'text-muted hover:text-ink'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <DragDropProvider
        sensors={sensors}
        plugins={planningPlugins}
        onDragStart={({ operation }) =>
          setDraggedId(operation.source ? String(operation.source.id) : null)
        }
        onDragMove={keepInView}
        onDragEnd={({ operation, canceled }) => {
          setDraggedId(null)
          const task = tasks.find(t => t.id === operation.source?.id)
          const target = operation.target && String(operation.target.id)
          if (canceled || !task || !target || task.dueOn === target) return
          droppedId.current = task.id
          onMove(task, target)
        }}
      >
        <div className="overflow-hidden rounded-2xl border border-line bg-panel shadow-sm">
          <div
            aria-hidden
            className="hidden grid-cols-7 border-b border-line/70 sm:grid"
          >
            {days.slice(0, 7).map(d => (
              <span
                key={d}
                className="px-2 py-2 text-[10px] font-bold uppercase tracking-[0.08em] text-muted"
              >
                {dayName(d)}
              </span>
            ))}
          </div>
          <ol
            ref={gridRef}
            className="relative sm:grid sm:auto-rows-fr sm:grid-cols-7"
          >
            {cells.map(cell => (
              <Day
                key={cell.day}
                day={cell.day}
                count={cell.events.length + cell.tasks.length}
                isToday={cell.day === today}
                outside={
                  span === 'month' && cell.day.slice(0, 7) !== day.slice(0, 7)
                }
                limit={span === 'week' ? Infinity : MONTH_LIMIT}
                expanded={expanded.has(cell.day)}
                onExpand={() =>
                  setExpanded(current => new Set(current).add(cell.day))
                }
                onAdd={() => onAdd(cell.day)}
              >
                {[
                  ...cell.events.map(found => (
                    <EventChip
                      key={`${found.event.id} ${found.at}`}
                      found={found}
                      timeZone={timeZone}
                    />
                  )),
                  ...cell.tasks.map(task => (
                    <TaskChip
                      key={task.id}
                      task={task}
                      tone={taskTone(task, timeZone, now)}
                      onOpen={open}
                    />
                  )),
                ]}
              </Day>
            ))}
          </ol>
        </div>
        <DragOverlay>
          {dragged ? (
            <div
              className={`${CHIP_CLASS} cursor-grabbing bg-[var(--ws-accent,#375b4b)] text-on-accent shadow-lg`}
            >
              <TaskLabel task={dragged} />
            </div>
          ) : null}
        </DragOverlay>
      </DragDropProvider>
    </section>
  )
}
