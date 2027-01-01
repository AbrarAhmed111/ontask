'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { DragDropProvider, DragOverlay, useDraggable } from '@dnd-kit/react'
import { CalendarPlus, CirclePlus } from 'lucide-react'
import {
  DayTimeline,
  PlacedBlock,
  PlacedEvent,
  TimelineHandle,
} from '@/components/planning/DayTimeline'
import { PrivateNotes } from '@/components/planning/PrivateNotes'
import { pointerOnly } from '@/components/planning/dragAndDrop'
import { ICON_BUTTON, MyTaskRow } from '@/components/planning/MyTaskRow'
import {
  MyTasksSkeleton,
  MyTasksUnavailable,
} from '@/components/planning/MyWorkClient'
import {
  TimeBlockDialog,
  TimeBlockValues,
} from '@/components/planning/TimeBlockDialog'
import { useMyTasks } from '@/components/planning/useMyTasks'
import { ReconnectGoogle } from '@/components/events/GoogleMeetings'
import { DailyTodo } from '@/components/daily-todo/DailyTodo'
import { DayTabs } from '@/components/planning/DayTabs'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { TaskPlanningProvider } from '@/components/workspaces/TaskPlanningContext'
import { useWorkspaceDetail } from '@/components/workspaces/WorkspaceDetailContext'
import { useGoogleMeetings } from '@/hooks/useGoogle'
import { useMyEvents } from '@/hooks/useMyEvents'
import { useTimeBlocks } from '@/hooks/useTimeBlocks'
import { workspaceToday } from '@/lib/dailyUpdates'
import { eventHref } from '@/lib/events'
import { eventsOn, fullDay } from '@/lib/planning/calendar'
import { MyTask, sortMyWork, todayLists } from '@/lib/planning/myWork'
import {
  DAY_END,
  DEFAULT_LENGTH,
  STEP,
  Span,
  TimeBlock,
  freeSpan,
  instantToMinutes,
  lengthForTask,
  lengthText,
  minutesToInstant,
  spanAt,
  spanText,
} from '@/lib/planning/timeline'
import { showErrorToast, showSuccessToast } from '@/lib/toast'

// An event without a length still has to be seen.
const EVENT_LENGTH = 30

// What to do today, from every workspace the person belongs to. Like My Work,
// it lives in the Personal Workspace, and holds the Daily Todo as well.
export function TodayClient() {
  const { isPersonal } = useWorkspaceDetail()
  return isPersonal ? <Today /> : null
}

function Today() {
  const mine = useMyTasks()
  const { items, minute, home, userId } = mine
  const timeZone = home?.timezone ?? 'UTC'
  const today = workspaceToday(timeZone, new Date(minute))
  const nowMinute = instantToMinutes(minute, today, timeZone)

  const { blocks, error, clearError, addBlock, changeBlock, removeBlock } =
    useTimeBlocks(
      home ? userId : undefined,
      minutesToInstant(today, 0, timeZone),
    )
  useEffect(() => {
    if (!error) return
    showErrorToast(error)
    clearError()
  }, [error, clearError])
  const events = useMyEvents(userId)
  const google = useGoogleMeetings(
    home ? minutesToInstant(today, 0, timeZone) : null,
    home ? minutesToInstant(today, DAY_END, timeZone) : null,
  )
  const allDay = google.meetings.filter(
    meeting =>
      meeting.allDay && meeting.startsAt <= today && meeting.endsAt >= today,
  )

  const placedBlocks = useMemo<PlacedBlock[]>(
    () =>
      blocks
        .map(block => ({
          block,
          span: {
            start: instantToMinutes(block.startsAt, today, timeZone),
            end: instantToMinutes(block.endsAt, today, timeZone),
          },
        }))
        .filter(({ span }) => span.start < DAY_END),
    [blocks, today, timeZone],
  )
  const placedEvents = useMemo<PlacedEvent[]>(
    () => [
      ...eventsOn([today], events, timeZone).map(({ event, at }) => {
        const start = instantToMinutes(at, today, timeZone)
        const length = event.durationMinutes ?? EVENT_LENGTH
        return {
          id: `${event.id}-${at}`,
          title: event.title,
          note: event.workspaceType === 'shared' ? event.workspaceName : null,
          href: eventHref(event.workspaceSlug, event.id),
          joinUrl: event.meetingUrl ?? null,
          span: { start, end: Math.min(DAY_END, start + length) },
        }
      }),
      ...google.meetings
        .filter(meeting => !meeting.allDay)
        .map(meeting => {
          const start = instantToMinutes(meeting.startsAt, today, timeZone)
          const end = instantToMinutes(meeting.endsAt, today, timeZone)
          return {
            id: `google-${meeting.id}`,
            title: meeting.title,
            note: 'Google Calendar',
            href: meeting.googleUrl,
            joinUrl: meeting.joinUrl,
            // Google has meetings of no length, which could not be seen.
            span: {
              start,
              end: Math.min(DAY_END, Math.max(end, start + STEP)),
            },
          }
        })
        .filter(({ span }) => span.start < DAY_END),
    ],
    [events, google.meetings, today, timeZone],
  )

  const lists = useMemo(() => {
    const planned = blocks
      .filter(block => Date.parse(block.endsAt) > minute)
      .map(block => block.taskId)
      .filter(id => id !== null)
    return todayLists(items, minute, new Set(planned))
  }, [items, minute, blocks])

  // ── setting time aside ────────────────────────────────────────────────────
  const timeline = useRef<TimelineHandle>(null)
  const times = ({ start, end }: Span) => ({
    startsAt: minutesToInstant(today, start, timeZone),
    endsAt: minutesToInstant(today, end, timeZone),
  })
  const setAside = ({ taskId, title, span }: TimeBlockValues) => {
    const item = items.find(({ task }) => task.id === taskId)
    addBlock({
      id: crypto.randomUUID(),
      taskId,
      title,
      ...times(span),
      task: item
        ? {
            name: item.task.name,
            slug: item.workspace.slug,
            accent: item.workspace.accent,
          }
        : null,
    })
  }
  const free = (length: number) =>
    freeSpan(
      [...placedBlocks, ...placedEvents].map(({ span }) => span),
      nowMinute,
      length,
    )
  const plan = (item: MyTask) => {
    const length = lengthForTask(item.task)
    const span = free(length)
    if (!span) {
      showErrorToast(
        `There is no free ${lengthText(length)} left today. Drag it to where you want it.`,
        { id: 'plan-task' },
      )
      return
    }
    setAside({ taskId: item.task.id, title: null, span })
    timeline.current?.show(span)
    showSuccessToast(`${spanText(span)} set aside.`)
  }

  const [dialog, setDialog] = useState<{
    block: TimeBlock | null
    span: Span
  } | null>(null)
  const remove = (block: TimeBlock) => {
    removeBlock(block.id)
    showSuccessToast('Time block removed.')
  }

  // ── dragging a task onto the timeline ─────────────────────────────────────
  const [drag, setDrag] = useState<{
    item: MyTask
    // From the row's corner to where it was grabbed.
    grab: { x: number; y: number }
    span: Span | null
  } | null>(null)
  const pointer = useRef({ x: 0, y: 0 })
  const spanUnder = (item: MyTask) => {
    const { x, y } = pointer.current
    const at = timeline.current?.minuteAt(x, y) ?? null
    return at === null ? null : spanAt(at, lengthForTask(item.task))
  }
  // Also as the timeline scrolls under a pointer that is held still.
  const followPointer = () =>
    setDrag(current => current && { ...current, span: spanUnder(current.item) })

  const list = (id: string, label: string, rows: MyTask[]) =>
    rows.length > 0 && (
      <section aria-labelledby={`today-${id}`}>
        <h3
          id={`today-${id}`}
          className={`mb-2 flex items-center gap-2 text-sm font-bold ${
            id === 'overdue' ? 'text-coral' : 'text-ink'
          }`}
        >
          {label}
          <span className="text-xs font-semibold tabular-nums text-muted">
            {rows.length}
          </span>
        </h3>
        <ul className="space-y-2">
          {rows.map(item => (
            <DraggableRow
              key={item.task.id}
              item={item}
              userId={userId}
              now={minute}
              liveSeconds={mine.liveSecondsOf(item.task)}
              onPlan={plan}
              onToggleTimer={mine.toggleTimer}
              onFinish={mine.finish}
              onMove={mine.move}
              onEdit={mine.openEdit}
            />
          ))}
        </ul>
      </section>
    )

  return (
    <TaskPlanningProvider
      workspaceId={home?.id ?? ''}
      userId={userId}
      timeZone={timeZone}
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <h2 className="phone-title text-lg font-bold tracking-tight text-ink">
            Today
          </h2>
          <p className="text-xs font-semibold text-muted">{fullDay(today)}</p>
        </div>
        <DayTabs current="today" />
        {mine.available && (
          <div className="flex gap-2">
            <Button
              variant="secondary"
              onClick={() =>
                setDialog({
                  block: null,
                  span:
                    free(DEFAULT_LENGTH) ?? spanAt(nowMinute, DEFAULT_LENGTH),
                })
              }
            >
              <CalendarPlus size={14} /> Set time aside
            </Button>
            <Button
              onClick={() =>
                mine.openAdd({ dueOn: today, reminderOffsets: [0] })
              }
            >
              <CirclePlus size={14} /> Add task
            </Button>
          </div>
        )}
      </div>
      <div className="mb-8 empty:hidden">
        <DailyTodo
          onCreateTask={(name, onSaved) => mine.openAdd({ name }, onSaved)}
        />
      </div>
      {!mine.available ? (
        <MyTasksUnavailable />
      ) : !mine.ready ? (
        <MyTasksSkeleton />
      ) : (
        <DragDropProvider
          {...pointerOnly}
          onDragStart={({ operation: { source, position } }) => {
            const item = items.find(({ task }) => task.id === source?.id)
            const row = source?.element?.getBoundingClientRect()
            if (!item || !row) return
            pointer.current = position.current
            setDrag({
              item,
              grab: {
                x: position.current.x - row.left,
                y: position.current.y - row.top,
              },
              span: null,
            })
          }}
          onDragMove={({ operation, to }) => {
            pointer.current = to ?? operation.position.current
            followPointer()
          }}
          onDragEnd={({ operation, canceled }) => {
            setDrag(null)
            if (canceled || !drag) return
            pointer.current = operation.position.current
            const span = spanUnder(drag.item)
            if (span) setAside({ taskId: drag.item.task.id, title: null, span })
          }}
        >
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
            <div className="space-y-6 lg:order-2">
              {lists.overdue.length + lists.today.length === 0 && (
                <EmptyState title="Nothing due today">
                  {lists.unplanned.length > 0
                    ? 'Pick something from the list below.'
                    : 'Add a task, or enjoy the free time.'}
                </EmptyState>
              )}
              {list('overdue', 'Overdue', lists.overdue)}
              {list('due', 'Due today', lists.today)}
              {list('unplanned', 'Not planned yet', lists.unplanned)}
              <PrivateNotes userId={userId} />
            </div>
            <div className="space-y-2 lg:sticky lg:top-24 lg:self-start">
              {google.expired && <ReconnectGoogle />}
              {allDay.length > 0 && (
                <ul aria-label="All day" className="flex flex-wrap gap-1.5">
                  {allDay.map(meeting => (
                    <li
                      key={meeting.id}
                      title="All day, from Google Calendar"
                      className="max-w-full truncate rounded-full border border-dashed border-sage bg-surface px-2.5 py-1 text-[11px] font-semibold text-ink"
                    >
                      {meeting.title}
                    </li>
                  ))}
                </ul>
              )}
              <DayTimeline
                handle={timeline}
                blocks={placedBlocks}
                events={placedEvents}
                nowMinute={nowMinute}
                ghost={
                  drag?.span
                    ? { ...drag.span, label: drag.item.task.name }
                    : dialog && !dialog.block
                      ? { ...dialog.span, label: 'New block' }
                      : null
                }
                onCreate={span => setDialog({ block: null, span })}
                onChange={(block, span) => changeBlock(block.id, times(span))}
                onOpen={block => {
                  const placed = placedBlocks.find(p => p.block === block)
                  if (placed) setDialog(placed)
                }}
                onRemove={remove}
                onScroll={followPointer}
              />
            </div>
          </div>
          <DragOverlay>
            {() =>
              drag && (
                <p
                  className="w-max max-w-64 cursor-grabbing truncate rounded-lg border border-[var(--ws-accent,#375b4b)] bg-panel px-3 py-2 text-xs font-bold text-ink shadow-xl"
                  style={{
                    transform: `translate(${drag.grab.x + 12}px, ${drag.grab.y + 12}px)`,
                  }}
                >
                  {drag.item.task.name}
                </p>
              )
            }
          </DragOverlay>
        </DragDropProvider>
      )}
      {dialog && (
        <TimeBlockDialog
          block={dialog.block}
          initialSpan={dialog.span}
          tasks={sortMyWork(items)}
          onSave={values => {
            if (dialog.block)
              changeBlock(dialog.block.id, {
                ...(values.title !== null && { title: values.title }),
                ...times(values.span),
              })
            else setAside(values)
            setDialog(null)
          }}
          onRemove={() => {
            if (dialog.block) remove(dialog.block)
            setDialog(null)
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {mine.dialogs}
    </TaskPlanningProvider>
  )
}

function DraggableRow({
  onPlan,
  ...row
}: Omit<
  Parameters<typeof MyTaskRow>[0],
  'actions' | 'touchActions' | 'dragRef' | 'dragging' | 'showWorkspace'
> & { onPlan: (item: MyTask) => void }) {
  const { ref, isDragging } = useDraggable({ id: row.item.task.id })
  return (
    <MyTaskRow
      {...row}
      dragRef={ref}
      dragging={isDragging}
      touchActions={[
        {
          label: 'Set time aside',
          icon: <CalendarPlus size={19} />,
          run: () => onPlan(row.item),
        },
      ]}
      actions={
        <button
          type="button"
          onClick={() => onPlan(row.item)}
          aria-label={`Set time aside for ${row.item.task.name}`}
          title="Set time aside today, or drag it onto the timeline"
          className={`${ICON_BUTTON} text-muted hover:text-ink`}
        >
          <CalendarPlus size={14} />
        </button>
      }
    />
  )
}
