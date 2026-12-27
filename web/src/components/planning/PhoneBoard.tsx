'use client'

import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { Pause, Play } from 'lucide-react'
import { CardBody, CardProps } from '@/components/planning/BoardCard'
import {
  COLUMN_DOTS,
  EMPTY_TEXT,
  TaskBoardProps,
} from '@/components/planning/TaskBoard'
import { TaskTouchRow } from '@/components/planning/TaskTouchRow'
import { useSideSwipe } from '@/hooks/useSideSwipe'
import {
  BOARD_COLUMNS,
  BoardColumn,
  BoardContext,
  COLUMN_LABELS,
} from '@/lib/planning/board'
import { neighbour } from '@/lib/touch/gestures'
import type { WorkspaceTask } from '@/types/workspace'

// The board on a phone: one column at a time, as a list. A swipe beside
// the tasks goes to the next one. Nothing is dragged; the sheet of a task, or
// the menu it opens when held, moves it.
export function PhoneBoard({
  columns,
  contextOf,
  liveSecondsOf,
  onMove,
  onOpen,
  canEdit,
  onEdit,
  onToggleTimer,
  doneAction,
  members,
  labels,
  timeZone,
  isPersonal,
  now,
}: TaskBoardProps) {
  const [column, setColumn] = useState<BoardColumn>('todo')
  const cards = columns[column]

  // The cards are memoised, so what they call has to keep its identity.
  const handlers = useRef({ onOpen, onToggleTimer, onMove, onEdit })
  useEffect(() => {
    handlers.current = { onOpen, onToggleTimer, onMove, onEdit }
  })
  const open = useCallback((id: string) => handlers.current.onOpen(id), [])
  const toggleTimer = useCallback(
    (task: WorkspaceTask, to: 'start' | 'pause') =>
      handlers.current.onToggleTimer(task, to),
    [],
  )
  const moveTask = useCallback(
    (task: WorkspaceTask, to: BoardColumn) => handlers.current.onMove(task, to),
    [],
  )
  const edit = useCallback(
    (task: WorkspaceTask) => handlers.current.onEdit(task),
    [],
  )

  const swipe = useSideSwipe(step => {
    const next = neighbour(BOARD_COLUMNS, column, step)
    if (next) setColumn(next)
  })
  // The buttons are wider than the screen, and a swipe over them does not
  // scroll them.
  const buttons = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const row = buttons.current
    const button = row?.querySelector<HTMLElement>('[aria-pressed=true]')
    if (!row || !button) return
    row.scrollTo({
      left: button.offsetLeft - (row.clientWidth - button.offsetWidth) / 2,
      behavior: 'smooth',
    })
  }, [column])

  return (
    // Room under a short list to swipe on.
    <div {...swipe} className="-mx-4 min-h-[60dvh] touch-pan-y px-4">
      <div
        ref={buttons}
        role="group"
        aria-label="Column"
        className="relative -mx-4 touch-pan-y mb-3 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none]"
      >
        {BOARD_COLUMNS.map(id => (
          <button
            key={id}
            type="button"
            aria-pressed={id === column}
            onClick={() => setColumn(id)}
            className={`inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full px-4 text-[15px] font-semibold ${
              id === column
                ? 'bg-[var(--ws-accent,#375b4b)] text-on-accent'
                : 'bg-slate-100 text-ink'
            }`}
          >
            <span
              aria-hidden
              className={`h-2 w-2 rounded-full ${COLUMN_DOTS[id]}`}
            />
            {COLUMN_LABELS[id]}
            <span className="tabular-nums opacity-75">
              {columns[id].length}
            </span>
          </button>
        ))}
      </div>
      {column === 'done' && doneAction && (
        <div className="mb-3 flex justify-end">{doneAction}</div>
      )}
      {cards.length === 0 ? (
        <p className="py-12 text-center text-[15px] text-muted">
          {EMPTY_TEXT[column]}
        </p>
      ) : (
        <div
          key={column}
          className="space-y-2.5 motion-safe:animate-[fadeIn_160ms_ease-out]"
        >
          {cards.map(card => (
            <PhoneTaskCard
              key={card.task.id}
              card={card}
              members={members}
              labels={labels}
              timeZone={timeZone}
              isPersonal={isPersonal}
              now={now}
              liveSeconds={liveSecondsOf(card.task)}
              contextOf={contextOf}
              canEdit={canEdit(card.task)}
              onOpen={open}
              onMove={moveTask}
              onEdit={edit}
              onToggleTimer={toggleTimer}
            />
          ))}
        </div>
      )}
    </div>
  )
}

const PhoneTaskCard = memo(function PhoneTaskCard({
  contextOf,
  canEdit,
  onOpen,
  onToggleTimer,
  onMove,
  onEdit,
  ...props
}: CardProps & {
  contextOf: (task: WorkspaceTask) => BoardContext
  canEdit: boolean
  onOpen: (taskId: string) => void
  onToggleTimer: (task: WorkspaceTask, to: 'start' | 'pause') => void
  onMove: (task: WorkspaceTask, column: BoardColumn) => void
  onEdit: (task: WorkspaceTask) => void
}) {
  const { task, timer } = props.card
  return (
    <TaskTouchRow
      task={task}
      context={contextOf(task)}
      onOpen={() => onOpen(task.id)}
      onToggleTimer={onToggleTimer}
      onMove={column => onMove(task, column)}
      onEdit={canEdit ? () => onEdit(task) : undefined}
      className="rounded-2xl"
    >
      <article
        className={`relative rounded-2xl border bg-panel p-4 active:bg-slate-50 ${
          props.liveSeconds !== null ? 'border-sage' : 'border-line'
        }`}
      >
        <CardBody
          {...props}
          title={
            <h3>
              <button
                type="button"
                onClick={() => onOpen(task.id)}
                // Stretched over the card, so all of it opens the task.
                className="mt-0.5 break-words text-left text-[17px] font-bold leading-snug text-ink after:absolute after:inset-0 after:rounded-2xl"
              >
                {task.name}
              </button>
            </h3>
          }
          controls={
            timer && (
              <TimerButton task={task} to={timer} onToggle={onToggleTimer} />
            )
          }
        />
      </article>
    </TaskTouchRow>
  )
})

// The round button that starts or pauses a task in a list.
export function TimerButton({
  task,
  to,
  onToggle,
}: {
  task: WorkspaceTask
  to: 'start' | 'pause'
  onToggle: (task: WorkspaceTask, to: 'start' | 'pause') => void
}) {
  return (
    <button
      type="button"
      onClick={() => onToggle(task, to)}
      aria-label={`${to === 'pause' ? 'Pause' : 'Start'} ${task.name}`}
      className={`relative z-10 ml-2 grid h-11 w-11 shrink-0 place-items-center rounded-full active:scale-95 ${
        to === 'pause'
          ? 'bg-coral/10 text-coral'
          : 'bg-[var(--ws-accent-soft,#e9f0ec)] text-[var(--ws-accent,#375b4b)]'
      }`}
    >
      {to === 'pause' ? (
        <Pause size={18} fill="currentColor" />
      ) : (
        <Play size={18} fill="currentColor" />
      )}
    </button>
  )
}
