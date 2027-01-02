import { CalendarClock, Repeat } from 'lucide-react'
import { PriorityBadge } from '@/components/development/DevelopmentBadges'
import { labelChipClass } from '@/lib/tasks/labels'
import {
  DueTone,
  RECURRENCE_SHORT_LABELS,
  describeDue,
} from '@/lib/tasks/planning'
import type { WorkspaceLabel, WorkspaceTask } from '@/types/workspace'

const DUE_CLASSES: Record<DueTone, string> = {
  overdue: 'bg-coral/10 text-coral',
  today: 'bg-[var(--ws-accent-soft,#e9f0ec)] text-[var(--ws-accent,#375b4b)]',
  later: 'bg-slate-100 text-ink/80',
  done: 'bg-slate-100 text-muted',
}

// A task's plan at a glance: priority, when it is due, whether it repeats, and
// its labels. Renders nothing for a task that has none of them.
export function TaskPlanMeta({
  task,
  timeZone,
  labels,
  now = Date.now(),
}: {
  task: Pick<
    WorkspaceTask,
    'priority' | 'dueOn' | 'dueTime' | 'status' | 'recurrence' | 'labelIds'
  >
  timeZone: string
  labels: WorkspaceLabel[]
  now?: number
}) {
  const due = describeDue(task, timeZone, now)
  const recurrence = RECURRENCE_SHORT_LABELS[task.recurrence ?? 'none']
  const own = labels.filter(label => task.labelIds?.includes(label.id))
  if (!task.priority && !due && own.length === 0) return null

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <PriorityBadge priority={task.priority} />
      {due && (
        <span
          className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-tiny font-bold ${DUE_CLASSES[due.tone]}`}
        >
          <CalendarClock size={10} aria-hidden />
          <span className="sr-only">Due: </span>
          {due.label}
          {recurrence && (
            <>
              <Repeat size={9} aria-hidden />
              {recurrence}
            </>
          )}
        </span>
      )}
      {own.map(label => (
        <span
          key={label.id}
          className={`max-w-[12rem] truncate rounded-full px-2 py-0.5 text-tiny font-bold ${labelChipClass(label.color)}`}
        >
          {label.name}
        </span>
      ))}
    </div>
  )
}
