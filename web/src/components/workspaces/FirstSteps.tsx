'use client'

import { useEffect, useState } from 'react'
import { Link } from '@/components/navigation/Link'
import { usePathname } from 'next/navigation'
import { Check, ChevronRight, X } from 'lucide-react'
import { useWorkspaceDetail } from '@/components/workspaces/WorkspaceDetailContext'
import { isAdminRole } from '@/lib/access'
import type { Goal, WorkspaceTask } from '@/types/workspace'

const keyOf = (workspaceId: string) => `ontask-first-steps-${workspaceId}`

// What to do first in a new shared workspace, for whoever runs it. It looks at
// the workspace itself, so a step is done however it was done, and the card
// goes away with the last one or when it is closed.
export function FirstSteps({
  tasks,
  goals,
}: {
  tasks: WorkspaceTask[]
  goals: Goal[]
}) {
  const { workspaceId, members, role, isPersonal } = useWorkspaceDetail()
  const base = usePathname().split('/').slice(0, 3).join('/')
  // Not shown until storage was asked, so a closed card never flashes.
  const [closed, setClosed] = useState(true)
  useEffect(() => {
    try {
      setClosed(localStorage.getItem(keyOf(workspaceId)) !== null)
    } catch {
      setClosed(false)
    }
  }, [workspaceId])

  const steps = [
    {
      label: 'Invite your team',
      hint: 'By email, from Members.',
      href: `${base}/members`,
      done: members.length > 1,
    },
    {
      label: 'Add the first task',
      hint: 'Give it a person and a due date.',
      href: `${base}/tasks?new`,
      done: tasks.length > 0,
    },
    {
      label: 'Make a Goal',
      hint: 'It holds the tasks that lead to one result.',
      href: `${base}?new-goal`,
      done: goals.length > 0,
    },
    {
      label: 'Start a timer',
      hint: 'The team sees who works on what.',
      href: `${base}/tasks`,
      done: tasks.some(
        task => task.workedSeconds > 0 || task.status !== 'queued',
      ),
    },
  ]
  const done = steps.filter(step => step.done).length
  if (isPersonal || closed || !isAdminRole(role) || done === steps.length)
    return null

  const close = () => {
    setClosed(true)
    try {
      localStorage.setItem(keyOf(workspaceId), '1')
    } catch {
      // Closed until the page is opened again.
    }
  }

  return (
    <section
      aria-labelledby="first-steps"
      className="rounded-2xl border border-line bg-panel p-4 sm:p-5"
    >
      <div className="mb-2 flex items-center justify-between gap-3">
        <h2
          id="first-steps"
          className="text-sm font-bold tracking-tight text-ink"
        >
          First steps{' '}
          <span className="font-mono text-xs font-normal text-muted">
            {done} of {steps.length}
          </span>
        </h2>
        <button
          type="button"
          aria-label="Close the first steps"
          onClick={close}
          className="rounded-lg p-1.5 text-muted transition hover:bg-slate-100 hover:text-ink"
        >
          <X size={15} />
        </button>
      </div>
      <ol className="grid gap-x-6 sm:grid-cols-2">
        {steps.map(step => (
          <li key={step.label} className="flex items-center gap-3 py-2">
            <span
              aria-hidden
              className={`grid h-6 w-6 shrink-0 place-items-center rounded-full border ${
                step.done
                  ? 'border-transparent bg-[var(--ws-accent,#375b4b)] text-on-accent'
                  : 'border-line'
              }`}
            >
              {step.done && <Check size={13} />}
            </span>
            {step.done ? (
              <p className="text-sm text-muted">
                <span className="sr-only">Done: </span>
                {step.label}
              </p>
            ) : (
              <Link href={step.href} className="group min-w-0 flex-1">
                <span className="flex items-center gap-0.5 text-sm font-semibold text-ink group-hover:underline">
                  {step.label} <ChevronRight size={13} aria-hidden />
                </span>
                <span className="block text-xs text-muted">{step.hint}</span>
              </Link>
            )}
          </li>
        ))}
      </ol>
    </section>
  )
}
