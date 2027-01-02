'use client'

import { ReactNode } from 'react'
import { Link } from '@/components/navigation/Link'
import { ArrowUpRight, ChevronRight, Pencil } from 'lucide-react'
import { PeopleOnTask } from '@/components/planning/PeopleOnTask'
import { RichTextView } from '@/components/tasks/RichText'
import { TaskPlanMeta } from '@/components/tasks/TaskPlanMeta'
import { Button } from '@/components/ui/Button'
import { Modal } from '@/components/ui/Modal'
import {
  BOARD_COLUMNS,
  BoardColumn,
  BoardContext,
  COLUMN_LABELS,
  columnOf,
  moveFor,
} from '@/lib/planning/board'
import type {
  WorkspaceLabel,
  WorkspaceMember,
  WorkspaceTask,
} from '@/types/workspace'

// The board's columns as buttons: everything a drag can do, without dragging.
// One that can't be used still answers a press with the reason.
export function MoveToColumn({
  task,
  context,
  onMove,
}: {
  task: WorkspaceTask
  context: BoardContext
  onMove: (task: WorkspaceTask, column: BoardColumn) => void
}) {
  const current = columnOf(task)
  return (
    <div
      role="group"
      aria-label="Move to"
      className="flex flex-wrap items-center gap-1.5"
    >
      <span aria-hidden className="mr-1 text-detail font-semibold text-muted">
        Move to
      </span>
      {BOARD_COLUMNS.map(column => {
        const move = moveFor(task, column, context)
        const refused = move && 'refused' in move ? move.refused : undefined
        const here = column === current
        return (
          <button
            key={column}
            type="button"
            aria-pressed={here}
            aria-disabled={refused !== undefined || undefined}
            title={refused}
            onClick={() => onMove(task, column)}
            className={`min-h-8 rounded-full border px-3 text-detail max-sm:min-h-11 font-semibold transition ${
              here
                ? 'border-[var(--ws-accent,#375b4b)] bg-[var(--ws-accent,#375b4b)] text-on-accent'
                : refused !== undefined
                  ? 'cursor-not-allowed border-line/70 text-muted/60'
                  : 'border-line text-ink hover:border-[var(--ws-accent,#375b4b)] hover:text-[var(--ws-accent,#375b4b)]'
            }`}
          >
            {COLUMN_LABELS[column]}
          </button>
        )
      })}
    </div>
  )
}

// A task opened from a list, the board or the calendar, beside them. `children`
// is all there is to it, with the timer, notes and blockers; a task made of subtasks has no timer of
// its own, so it shows those instead.
export function TaskDetailsModal({
  task,
  subtasks,
  goal,
  parentName,
  context,
  members,
  labels,
  timeZone,
  onMove,
  onEdit,
  onOpenTask,
  onClose,
  heading,
  orderOfWork,
  children,
}: {
  task: WorkspaceTask
  subtasks: WorkspaceTask[]
  goal: { name: string; href: string } | null
  parentName: string | null
  context: BoardContext
  members: WorkspaceMember[]
  labels: WorkspaceLabel[]
  timeZone: string
  onMove: (task: WorkspaceTask, column: BoardColumn) => void
  // Omitted for a task this person may not edit.
  onEdit?: (task: WorkspaceTask) => void
  onOpenTask: (taskId: string) => void
  onClose: () => void
  // The name, where it can be changed.
  heading?: ReactNode
  // For a task made of subtasks; `children` has its own.
  orderOfWork?: ReactNode
  children: ReactNode
}) {
  return (
    <Modal
      eyebrow={
        [goal?.name, parentName].filter(Boolean).join(' › ') || undefined
      }
      title={task.name}
      heading={heading}
      side
      size="lg"
      onClose={onClose}
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <MoveToColumn task={task} context={context} onMove={onMove} />
          {goal && (
            <Link
              href={goal.href}
              className="inline-flex items-center gap-1 text-detail font-semibold text-muted transition hover:text-[var(--ws-accent,#375b4b)]"
            >
              Open the Goal <ArrowUpRight size={12} />
            </Link>
          )}
        </div>
        {subtasks.length === 0 ? (
          children
        ) : (
          <>
            <TaskPlanMeta task={task} timeZone={timeZone} labels={labels} />
            {task.description && (
              <RichTextView
                value={task.description}
                className="text-sm leading-relaxed text-ink/90"
              />
            )}
            <ul className="divide-y divide-line/70 rounded-xl border border-line">
              {subtasks.map(subtask => (
                <li key={subtask.id}>
                  <button
                    type="button"
                    onClick={() => onOpenTask(subtask.id)}
                    className="flex w-full items-center gap-3 px-3 py-2.5 text-left transition hover:bg-slate-100"
                  >
                    <span className="min-w-0 flex-1 truncate text-xs font-semibold text-ink">
                      {subtask.name}
                    </span>
                    {!context.isPersonal && (
                      <PeopleOnTask task={subtask} members={members} isPlain />
                    )}
                    <span className="shrink-0 text-tiny font-semibold text-muted">
                      {COLUMN_LABELS[columnOf(subtask)]}
                    </span>
                    <ChevronRight
                      size={14}
                      className="shrink-0 text-muted"
                      aria-hidden
                    />
                  </button>
                </li>
              ))}
            </ul>
            {orderOfWork}
            {onEdit && (
              <div className="flex justify-end">
                <Button variant="secondary" onClick={() => onEdit(task)}>
                  <Pencil size={13} /> Edit
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  )
}
