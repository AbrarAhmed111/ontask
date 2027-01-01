'use client'

import { ReactNode, useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import { PeopleOnTask } from '@/components/planning/PeopleOnTask'
import { mentionLabel } from '@/lib/mentions'
import type { AttentionItem } from '@/lib/planning/attention'
import { formatDay } from '@/lib/dailyUpdates'
import type { TaskBlocker, WorkspaceMember } from '@/types/workspace'

const SHOWN = 5

const dayCount = (days: number) => `${days} day${days === 1 ? '' : 's'}`

const KIND_LABELS: Record<AttentionItem['kind'], string> = {
  overdue: 'Overdue',
  blocked: 'Blocked',
  delayed: 'Will be late',
  unassigned: 'Nobody on it',
}

// What is wrong, in one line.
export function reasonOf(
  item: AttentionItem,
  nameOfTask: (id: string) => string | undefined,
  blocker: TaskBlocker | undefined,
  members: readonly WorkspaceMember[],
): string {
  const { kind, days, delay } = item
  if (kind === 'overdue')
    return days === 0 ? 'The time has passed.' : `${dayCount(days)} late.`
  if (kind === 'unassigned')
    return days <= 0 ? 'Due today.' : `Due in ${dayCount(days)}.`
  if (kind === 'delayed' && delay) {
    const waitsFor = delay.becauseOf ? nameOfTask(delay.becauseOf) : undefined
    return `${waitsFor ? `Waits for “${waitsFor}”. ` : ''}Ready ${formatDay(delay.expectedOn)} at the earliest, ${dayCount(delay.days)} late.`
  }
  const asked = (blocker?.mentionedUserIds ?? []).flatMap(id => {
    const member = members.find(m => m.userId === id)
    return member ? [mentionLabel(member)] : []
  })
  return [blocker?.reason, asked.length && `Waiting for ${asked.join(', ')}.`]
    .filter(Boolean)
    .join(' ')
}

// The work of a workspace that is stuck, late or about to be, worst first.
// Renders nothing when all is well.
export function NeedsAttention({
  items,
  nameOfTask,
  goalName,
  blockerFor,
  members,
  isPersonal,
  onOpen,
  fallback = null,
}: {
  items: AttentionItem[]
  nameOfTask: (id: string) => string | undefined
  goalName: (goalId: string) => string | undefined
  blockerFor: (taskId: string) => TaskBlocker | undefined
  members: WorkspaceMember[]
  isPersonal: boolean
  onOpen: (taskId: string) => void
  // Instead of nothing.
  fallback?: ReactNode
}) {
  const [all, setAll] = useState(false)
  if (items.length === 0) return fallback
  return (
    <section
      aria-labelledby="needs-attention"
      className="rounded-2xl border border-coral/25 bg-coral/5 p-4 sm:p-5"
    >
      <h2
        id="needs-attention"
        className="mb-3 flex items-center gap-2 text-sm font-bold tracking-tight text-coral"
      >
        <AlertTriangle size={15} aria-hidden /> Needs attention
        <span className="font-mono text-xs font-normal">{items.length}</span>
      </h2>
      <ul className="divide-y divide-line/70 overflow-hidden rounded-xl border border-line bg-panel">
        {(all ? items : items.slice(0, SHOWN)).map(item => {
          const { task, kind } = item
          const goal = task.goalId ? goalName(task.goalId) : undefined
          return (
            <li
              key={task.id}
              className="relative flex items-start justify-between gap-3 px-4 py-2.5 transition hover:bg-slate-50"
            >
              <div className="min-w-0">
                <button
                  type="button"
                  onClick={() => onOpen(task.id)}
                  className="block max-w-full truncate text-left text-[13px] font-semibold text-ink after:absolute after:inset-0"
                >
                  {task.name}
                </button>
                <p className="mt-0.5 line-clamp-2 break-words text-xs leading-5 text-muted">
                  <span className="font-semibold text-coral">
                    {KIND_LABELS[kind]}.
                  </span>{' '}
                  {reasonOf(item, nameOfTask, blockerFor(task.id), members)}
                  {goal && ` · ${goal}`}
                </p>
              </div>
              {!isPersonal && (
                <span className="relative z-10 shrink-0 pt-0.5">
                  <PeopleOnTask task={task} members={members} />
                </span>
              )}
            </li>
          )
        })}
      </ul>
      {items.length > SHOWN && (
        <button
          type="button"
          aria-expanded={all}
          onClick={() => setAll(current => !current)}
          className="mt-2 min-h-8 px-1 text-xs font-semibold text-muted hover:text-ink"
        >
          {all ? 'Show less' : `Show ${items.length - SHOWN} more`}
        </button>
      )}
    </section>
  )
}
