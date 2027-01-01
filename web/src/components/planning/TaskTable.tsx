'use client'

import { useEffect, useMemo, useState } from 'react'
import { Check, CheckSquare, Trash2, X } from 'lucide-react'
import { PriorityFlag } from '@/components/development/DevelopmentBadges'
import { PeopleOnTask, personName } from '@/components/planning/PeopleOnTask'
import { TaskPlanMeta } from '@/components/tasks/TaskPlanMeta'
import { Button } from '@/components/ui/Button'
import { ConfirmModal } from '@/components/ui/ConfirmModal'
import { SelectMenu } from '@/components/ui/SelectMenu'
import { PRIORITIES, PRIORITY_LABELS } from '@/lib/development/tracking'
import { COLUMN_LABELS, columnOf } from '@/lib/planning/board'
import type {
  TaskPriority,
  WorkspaceLabel,
  WorkspaceMember,
  WorkspaceTask,
} from '@/types/workspace'

const PAGE = 100

const plural = (count: number) => `${count} task${count === 1 ? '' : 's'}`

export type BulkActions = {
  // Each is given only the tasks this person may do it to, and says how many
  // were left alone.
  plan: (
    tasks: WorkspaceTask[],
    update: Partial<Pick<WorkspaceTask, 'dueOn' | 'startOn' | 'priority'>>,
  ) => void
  assign: (tasks: WorkspaceTask[], userId: string | null) => void
  finish: (tasks: WorkspaceTask[]) => void
  remove: (tasks: WorkspaceTask[]) => void
}

// Every task in rows, to look many over and change them together.
export function TaskTable({
  tasks,
  goalNames,
  members,
  labels,
  timeZone,
  now,
  isPersonal,
  actions,
  onOpen,
}: {
  tasks: WorkspaceTask[]
  goalNames: ReadonlyMap<string, string>
  members: WorkspaceMember[]
  labels: WorkspaceLabel[]
  timeZone: string
  now: number
  isPersonal: boolean
  actions: BulkActions
  onOpen: (taskId: string) => void
}) {
  const [shown, setShown] = useState(PAGE)
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set())
  const [removing, setRemoving] = useState(false)
  const visible = tasks.slice(0, shown)
  // One hidden by a filter or deleted since is no longer chosen.
  const selected = useMemo(
    () => tasks.filter(task => chosen.has(task.id)),
    [tasks, chosen],
  )
  const clear = () => setChosen(new Set())
  useEffect(() => {
    if (selected.length === 0) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key === 'Escape' &&
        !event.defaultPrevented &&
        !document.querySelector('[aria-modal="true"]')
      )
        setChosen(new Set())
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [selected.length])
  const toggle = (id: string) =>
    setChosen(current => {
      const next = new Set(current)
      if (!next.delete(id)) next.add(id)
      return next
    })
  const allVisible =
    visible.length > 0 && visible.every(task => chosen.has(task.id))

  return (
    <div>
      {selected.length > 0 && (
        <div
          role="region"
          aria-label="Change the chosen tasks"
          className="sticky top-20 z-30 mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-[var(--ws-accent,#375b4b)] bg-panel p-2 pl-3 shadow-md"
        >
          <p role="status" className="mr-1 text-xs font-bold text-ink">
            {selected.length} chosen
          </p>
          <label className="flex items-center gap-1.5 text-xs font-semibold text-muted">
            Due
            <input
              type="date"
              // Empty again after each use, so the same day can be set twice.
              key={selected.map(task => task.dueOn).join()}
              aria-label="Due date for the chosen tasks"
              onChange={event =>
                event.target.value &&
                actions.plan(selected, { dueOn: event.target.value })
              }
              className="h-8 rounded-lg border border-line bg-surface px-2 text-xs text-ink"
            />
          </label>
          <SelectMenu<TaskPriority | 'none' | ''>
            label="Priority for the chosen tasks"
            size="sm"
            className="w-32"
            placeholder="Priority"
            value=""
            options={[
              { value: 'none', label: 'No priority' },
              ...[...PRIORITIES].reverse().map(priority => ({
                value: priority,
                label: PRIORITY_LABELS[priority],
                icon: <PriorityFlag priority={priority} />,
              })),
            ]}
            onChange={priority =>
              actions.plan(selected, {
                priority: priority === 'none' || !priority ? null : priority,
              })
            }
          />
          {!isPersonal && (
            <SelectMenu<string>
              label="Assign the chosen tasks"
              size="sm"
              className="w-36"
              placeholder="Assign to"
              value=""
              options={[
                { value: 'nobody', label: 'Nobody' },
                ...members.map(member => ({
                  value: member.userId,
                  label: personName(member),
                })),
              ]}
              onChange={id =>
                actions.assign(selected, id === 'nobody' ? null : id)
              }
            />
          )}
          <Button variant="secondary" onClick={() => actions.finish(selected)}>
            <Check size={13} /> Finish
          </Button>
          <Button variant="danger" onClick={() => setRemoving(true)}>
            <Trash2 size={13} /> Delete
          </Button>
          <button
            type="button"
            aria-label="Choose none"
            title="Choose none (Esc)"
            onClick={clear}
            className="ml-auto grid h-8 w-8 place-items-center rounded-lg text-muted hover:bg-slate-100 hover:text-ink"
          >
            <X size={15} />
          </button>
        </div>
      )}

      <div className="overflow-hidden rounded-2xl border border-line bg-panel">
        <label className="flex items-center gap-3 border-b border-line px-4 py-2.5 text-xs font-semibold text-muted">
          <input
            type="checkbox"
            checked={allVisible}
            onChange={() =>
              setChosen(
                allVisible ? new Set() : new Set(visible.map(task => task.id)),
              )
            }
            className="h-4 w-4 accent-[var(--ws-accent,#375b4b)]"
          />
          {allVisible ? 'Choose none' : `Choose all ${visible.length}`}
        </label>
        <ul className="divide-y divide-line/70">
          {visible.map(task => {
            const on = chosen.has(task.id)
            const over =
              task.status === 'completed' || task.status === 'skipped'
            const goal = task.goalId ? goalNames.get(task.goalId) : undefined
            return (
              <li
                key={task.id}
                className={`relative flex items-center gap-3 px-4 py-2.5 transition ${on ? 'bg-[var(--ws-accent-soft,#e9f0ec)]' : 'hover:bg-slate-50'}`}
              >
                <input
                  type="checkbox"
                  aria-label={`Choose ${task.name}`}
                  checked={on}
                  onChange={() => toggle(task.id)}
                  className="relative z-10 h-4 w-4 shrink-0 accent-[var(--ws-accent,#375b4b)]"
                />
                <div className="min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => onOpen(task.id)}
                    className={`block max-w-full truncate text-left text-[13px] font-semibold after:absolute after:inset-0 ${over ? 'text-muted line-through' : 'text-ink'}`}
                  >
                    {task.name}
                  </button>
                  <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted">
                    {goal && <span className="truncate">{goal}</span>}
                    <TaskPlanMeta
                      task={task}
                      timeZone={timeZone}
                      labels={labels}
                      now={now}
                    />
                  </div>
                </div>
                {!isPersonal && (
                  <span className="relative z-10 shrink-0 max-sm:hidden">
                    <PeopleOnTask task={task} members={members} />
                  </span>
                )}
                <span className="w-20 shrink-0 text-right text-xs font-semibold text-muted">
                  {COLUMN_LABELS[columnOf(task)]}
                </span>
              </li>
            )
          })}
        </ul>
      </div>
      {tasks.length > shown && (
        <button
          type="button"
          onClick={() => setShown(current => current + PAGE)}
          className="mt-3 inline-flex min-h-9 items-center gap-1.5 text-xs font-semibold text-muted hover:text-ink"
        >
          <CheckSquare size={13} aria-hidden /> Show{' '}
          {Math.min(PAGE, tasks.length - shown)} more of {tasks.length}
        </button>
      )}
      {removing && (
        <ConfirmModal
          title={`Delete ${plural(selected.length)}?`}
          message="You can bring them back for 30 days, in Settings. Ones you may not delete stay."
          confirmLabel="Delete"
          onConfirm={() => {
            setRemoving(false)
            actions.remove(selected)
            clear()
          }}
          onClose={() => setRemoving(false)}
        />
      )}
    </div>
  )
}
