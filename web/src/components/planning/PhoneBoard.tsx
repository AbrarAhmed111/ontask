'use client'

import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { Pause, Play } from 'lucide-react'
import { CardBody, CardProps } from '@/components/planning/BoardCard'
import {
  COLUMN_DOTS,
  EMPTY_TEXT,
  TaskBoardProps,
} from '@/components/planning/TaskBoard'
import { BOARD_COLUMNS, BoardColumn, COLUMN_LABELS } from '@/lib/planning/board'
import type { WorkspaceTask } from '@/types/workspace'

// The board on a phone: one column at a time, as a list. Nothing is dragged;
// the sheet of a task moves it.
export function PhoneBoard({
  columns,
  liveSecondsOf,
  onOpen,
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
  const handlers = useRef({ onOpen, onToggleTimer })
  useEffect(() => {
    handlers.current = { onOpen, onToggleTimer }
  })
  const open = useCallback((id: string) => handlers.current.onOpen(id), [])
  const toggleTimer = useCallback(
    (task: WorkspaceTask, to: 'start' | 'pause') =>
      handlers.current.onToggleTimer(task, to),
    [],
  )

  return (
    <div>
      <div
        role="group"
        aria-label="Column"
        className="-mx-4 mb-3 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none]"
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
        <div className="space-y-2.5">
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
              onOpen={open}
              onToggleTimer={toggleTimer}
            />
          ))}
        </div>
      )}
    </div>
  )
}

const PhoneTaskCard = memo(function PhoneTaskCard({
  onOpen,
  onToggleTimer,
  ...props
}: CardProps & {
  onOpen: (taskId: string) => void
  onToggleTimer: (task: WorkspaceTask, to: 'start' | 'pause') => void
}) {
  const { task, timer } = props.card
  return (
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
