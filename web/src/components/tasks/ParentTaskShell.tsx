'use client'

import { ReactNode, useState } from 'react'
import { ChevronDown, ChevronRight, CirclePlus, Trash2 } from 'lucide-react'
import type { TaskDragProps } from '@/components/tasks/TaskRow'

// The frame for a task that groups subtasks. Parents are containers, not
// runnable — no Start button anywhere on this card. Progress is always shown
// as counts (never a bare percentage) so skipped work stays visible rather
// than silently folding into "completed".
//
// Both data models name their finished states `completed` and `skipped`, which
// is all the counts need, so this is generic over the task type. Each caller
// supplies its own header `extras` (assignees, dependencies, notes, ...) and
// renders its own subtask rows as `children`.
export function ParentTaskShell<T extends { status: string }>({
  title,
  subtasks,
  getWorkedSeconds,
  extras,
  meta,
  panel,
  onAddSubtask,
  onDelete,
  drag,
  children,
}: {
  title: string
  subtasks: T[]
  getWorkedSeconds: (task: T) => number
  // Header controls between the summary and "Add subtask".
  extras?: ReactNode
  // A row of its own under the header: how the task is planned.
  meta?: ReactNode
  // Content shown under the header, above the subtasks (e.g. an open notes
  // panel).
  panel?: ReactNode
  onAddSubtask: () => void
  // Omitted for a task this person may not delete.
  onDelete?: () => void
  drag?: TaskDragProps
  // The subtask rows, shown while expanded.
  children: ReactNode
}) {
  const [expanded, setExpanded] = useState(false)
  const completed = subtasks.filter(task => task.status === 'completed').length
  const skipped = subtasks.filter(task => task.status === 'skipped').length
  const remaining = subtasks.length - completed - skipped
  const focusedSeconds = subtasks.reduce(
    (total, task) => total + getWorkedSeconds(task),
    0,
  )

  return (
    <div
      draggable={Boolean(drag)}
      onDragStart={drag?.onDragStart}
      onDragOver={drag?.onDragOver}
      onDrop={drag?.onDrop}
      className="group"
    >
      <div className="flex min-h-12 flex-wrap items-center gap-x-2 gap-y-1 py-1.5 pl-2 pr-3">
        <button
          type="button"
          onClick={() => setExpanded(open => !open)}
          aria-label={expanded ? 'Collapse subtasks' : 'Expand subtasks'}
          aria-expanded={expanded}
          className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-muted transition hover:bg-slate-100 hover:text-ink max-sm:h-11 max-sm:w-11"
        >
          {expanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
        </button>
        <div className="flex min-w-[10rem] flex-1 flex-wrap items-baseline gap-x-2.5">
          <h3 className="min-w-0 truncate text-sm font-semibold text-ink">
            {title}
          </h3>
          <p className="text-detail text-muted">
            {completed} completed
            {skipped > 0 ? ` · ${skipped} skipped` : ''} · {remaining} remaining
            · {Math.round(focusedSeconds / 60)}m focused
          </p>
        </div>
        {extras}
        <button
          type="button"
          onClick={onAddSubtask}
          className="inline-flex min-h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2 text-xs font-semibold text-[var(--ws-accent,#375b4b)] transition hover:bg-slate-100"
        >
          <CirclePlus size={13} /> Add subtask
        </button>
        {onDelete && (
          <button
            type="button"
            aria-label={`Delete ${title}`}
            onClick={onDelete}
            className="rounded-lg p-2 text-muted transition hover:bg-coral/10 hover:text-coral"
          >
            <Trash2 size={15} />
          </button>
        )}
      </div>
      {/* Hidden when there is nothing in it (a task without a plan). */}
      <div className="-mt-1 pb-2.5 pl-12 pr-4 empty:hidden">{meta}</div>
      {panel && (
        <div className="border-t border-line/70 py-4 pl-12 pr-4 max-sm:pl-4">
          {panel}
        </div>
      )}
      {expanded && (
        <div className="divide-y divide-line/70 border-t border-line/70 pl-8 max-sm:pl-3">
          {children}
        </div>
      )}
    </div>
  )
}
