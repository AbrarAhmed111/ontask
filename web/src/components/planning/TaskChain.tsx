import { ArrowDown } from 'lucide-react'
import type { Delay } from '@/lib/planning/delays'
import { formatDay } from '@/lib/dailyUpdates'
import type { WorkspaceTask } from '@/types/workspace'

const SHOWN = 6

// What has to be done before a task and what waits for it, in order, with what
// will be late. Renders nothing for a task that stands alone.
export function TaskChain({
  task,
  before,
  after,
  delays,
  onOpen,
}: {
  task: WorkspaceTask
  // Nearest first, both.
  before: WorkspaceTask[]
  after: WorkspaceTask[]
  delays: ReadonlyMap<string, Delay>
  onOpen: (taskId: string) => void
}) {
  const delay = delays.get(task.id)
  if (before.length + after.length === 0) return null
  const late = after.filter(one => delays.has(one.id)).length
  const row = (one: WorkspaceTask, isThis = false) => {
    const over = one.status === 'completed' || one.status === 'skipped'
    const itsDelay = delays.get(one.id)
    return (
      <li key={one.id} className="flex items-baseline gap-2">
        {isThis ? (
          <span className="min-w-0 truncate text-xs font-bold text-ink">
            {one.name}
          </span>
        ) : (
          <button
            type="button"
            onClick={() => onOpen(one.id)}
            className={`min-w-0 truncate text-left text-xs hover:underline ${over ? 'text-muted line-through' : 'text-ink'}`}
          >
            {one.name}
          </button>
        )}
        <span
          className={`shrink-0 text-tiny ${itsDelay ? 'font-semibold text-coral' : 'text-muted'}`}
        >
          {itsDelay
            ? `${itsDelay.days} day${itsDelay.days === 1 ? '' : 's'} late`
            : over
              ? 'done'
              : one.dueOn
                ? `due ${formatDay(one.dueOn)}`
                : ''}
        </span>
      </li>
    )
  }
  const arrow = (key: string) => (
    <li key={key} aria-hidden className="text-muted">
      <ArrowDown size={12} />
    </li>
  )
  return (
    <section
      aria-label="Order of work"
      className="rounded-xl border border-line/70 bg-surface/50 p-3"
    >
      <h3 className="mb-2 text-xs font-bold text-ink">Order of work</h3>
      <ol className="space-y-1">
        {before.length > SHOWN && (
          <li className="text-tiny text-muted">
            {before.length - SHOWN} earlier
          </li>
        )}
        {before
          .slice(0, SHOWN)
          .reverse()
          .map(one => row(one))}
        {before.length > 0 && arrow('before')}
        {row(task, true)}
        {after.length > 0 && arrow('after')}
        {after.slice(0, SHOWN).map(one => row(one))}
        {after.length > SHOWN && (
          <li className="text-tiny text-muted">{after.length - SHOWN} later</li>
        )}
      </ol>
      {(delay || late > 0) && (
        <p className="mt-2 text-xs text-coral">
          {[
            delay &&
              `As things stand this is ready ${formatDay(delay.expectedOn)} at the earliest.`,
            late > 0 &&
              `${late} task${late === 1 ? '' : 's'} after it will be late.`,
          ]
            .filter(Boolean)
            .join(' ')}
        </p>
      )}
    </section>
  )
}
