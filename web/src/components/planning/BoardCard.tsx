'use client'

import { memo, ReactNode } from 'react'
import { useDraggable } from '@dnd-kit/react'
import { GripVertical, Link2, ListTree, Pause, Play } from 'lucide-react'
import { NO_DRAG } from '@/components/planning/dragAndDrop'
import { PeopleOnTask } from '@/components/planning/PeopleOnTask'
import { TaskPlanMeta } from '@/components/tasks/TaskPlanMeta'
import { nameList } from '@/lib/planning/board'
import { formatTime } from '@/lib/time'
import type {
  WorkspaceLabel,
  WorkspaceMember,
  WorkspaceTask,
} from '@/types/workspace'

// Everything a card shows besides the task itself, worked out once per change
// rather than once per second (see TaskBoard).
export type BoardCardData = {
  task: WorkspaceTask
  goalName: string | null
  parentName: string | null
  waitingOn: string[]
  subtasks: number
  openSubtasks: number
  blockedReason: string | null
  timer: 'start' | 'pause' | null
  // Why it can't be dragged anywhere, for a card without a handle.
  locked: string | null
}

export type CardProps = {
  card: BoardCardData
  members: WorkspaceMember[]
  labels: WorkspaceLabel[]
  timeZone: string
  isPersonal: boolean
  // Only while a timer runs on it.
  liveSeconds: number | null
  // Changes once a minute: "Overdue" has to appear by itself.
  now: number
}

export function CardBody({
  card,
  members,
  labels,
  timeZone,
  isPersonal,
  liveSeconds,
  now,
  title,
  controls,
}: CardProps & { title: ReactNode; controls?: ReactNode }) {
  const { task } = card
  const path = [card.goalName, card.parentName].filter(Boolean).join(' › ')
  const over = task.status === 'completed' || task.status === 'skipped'
  const seconds =
    liveSeconds ?? (task.workedSeconds > 0 ? task.workedSeconds : null)
  return (
    <>
      <div className="flex items-start gap-1.5">
        <div className="min-w-0 flex-1">
          {path && (
            <p title={path} className="truncate text-[10px] text-muted">
              {path}
            </p>
          )}
          {title}
        </div>
        {controls}
      </div>
      <div className="mt-2 space-y-2 empty:hidden">
        <TaskPlanMeta
          task={task}
          timeZone={timeZone}
          labels={labels}
          now={now}
        />
        {card.blockedReason && (
          <p className="line-clamp-2 rounded-md bg-coral/5 px-2 py-1 text-[10px] font-semibold text-coral">
            {card.blockedReason}
          </p>
        )}
        {card.waitingOn.length > 0 && !over && (
          <p className="flex items-start gap-1 text-[10px] font-semibold text-coral">
            <Link2 size={11} className="mt-px shrink-0" aria-hidden />
            <span className="line-clamp-2">
              Waiting on {nameList(card.waitingOn)}
            </span>
          </p>
        )}
        {card.subtasks > 0 && (
          <p className="flex items-center gap-1 text-[10px] font-semibold text-muted">
            <ListTree size={11} aria-hidden />
            {card.subtasks - card.openSubtasks} of {card.subtasks} subtasks done
          </p>
        )}
        {(!isPersonal || seconds !== null || task.status === 'skipped') && (
          <div className="flex items-end justify-between gap-2">
            {isPersonal ? (
              <span />
            ) : (
              <PeopleOnTask task={task} members={members} />
            )}
            <span className="flex shrink-0 items-center gap-1 whitespace-nowrap font-mono text-[10px] tabular-nums text-muted">
              {task.status === 'skipped' && 'Skipped'}
              {liveSeconds !== null && (
                <span
                  aria-hidden
                  className="h-1.5 w-1.5 rounded-full bg-emerald-500 motion-safe:animate-pulse"
                />
              )}
              {seconds !== null && formatTime(seconds, liveSeconds === null)}
            </span>
          </div>
        )}
      </div>
    </>
  )
}

const CARD_CLASS =
  'rounded-xl border bg-panel p-3 text-left shadow-sm transition-[border-color,box-shadow,opacity]'

// One task on the board. The whole card opens it and, with a mouse, drags it;
// the handle is for touch and the keyboard. A card that can't go anywhere has
// no handle, and its tooltip says why.
export const BoardCard = memo(function BoardCard({
  onOpen,
  onToggleTimer,
  ...props
}: CardProps & {
  onOpen: (taskId: string) => void
  onToggleTimer: (task: WorkspaceTask, to: 'start' | 'pause') => void
}) {
  const { card } = props
  const { task } = card
  const { ref, handleRef, isDragging } = useDraggable({
    id: task.id,
    data: { label: task.name },
    disabled: card.locked !== null,
  })
  return (
    <article
      ref={ref}
      title={card.locked ?? undefined}
      className={`relative ${CARD_CLASS} hover:border-sage hover:shadow-md ${
        props.liveSeconds !== null ? 'border-sage' : 'border-line'
      } ${isDragging ? 'opacity-40' : ''} ${
        card.locked === null ? 'cursor-grab' : ''
      }`}
    >
      <CardBody
        {...props}
        title={
          <h4>
            <button
              type="button"
              onClick={() => onOpen(task.id)}
              // Stretched over the card, so all of it opens the task.
              className="cursor-[inherit] break-words text-left text-xs font-bold leading-snug text-ink outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-[var(--ws-accent,#375b4b)]"
            >
              {task.name}
            </button>
          </h4>
        }
        controls={
          <div className="relative z-10 -mr-1 -mt-1 flex shrink-0 items-center">
            {card.timer && (
              <button
                type="button"
                {...NO_DRAG}
                onClick={() => onToggleTimer(task, card.timer!)}
                aria-label={`${card.timer === 'pause' ? 'Pause' : 'Start'} ${task.name}`}
                title={card.timer === 'pause' ? 'Pause' : 'Start'}
                className={`grid h-7 w-7 place-items-center rounded-lg transition hover:bg-slate-100 ${
                  card.timer === 'pause'
                    ? 'text-coral'
                    : 'text-[var(--ws-accent,#375b4b)]'
                }`}
              >
                {card.timer === 'pause' ? (
                  <Pause size={13} fill="currentColor" />
                ) : (
                  <Play size={13} fill="currentColor" />
                )}
              </button>
            )}
            {card.locked === null && (
              <button
                type="button"
                ref={handleRef}
                data-handle={task.id}
                aria-label={`Move ${task.name}`}
                title="Drag to move"
                className="grid h-7 w-6 cursor-grab touch-none place-items-center rounded-lg text-muted transition hover:bg-slate-100 hover:text-ink"
              >
                <GripVertical size={14} />
              </button>
            )}
          </div>
        }
      />
    </article>
  )
})

// The copy that follows the pointer. Over a column that won't take it, it says
// why: there, because it covers whatever the column itself would say.
export function BoardCardPreview({
  refused,
  ...props
}: CardProps & { refused: string | null }) {
  return (
    <div
      className={`${CARD_CLASS} rotate-1 cursor-grabbing shadow-xl ${
        refused ? 'border-coral/50' : 'border-[var(--ws-accent,#375b4b)]'
      }`}
    >
      <CardBody
        {...props}
        title={
          <p className="break-words text-xs font-bold leading-snug text-ink">
            {props.card.task.name}
          </p>
        }
      />
      {refused && (
        <p className="mt-2 rounded-lg bg-coral/10 px-2 py-1.5 text-[11px] font-semibold text-coral">
          {refused}
        </p>
      )}
    </div>
  )
}
