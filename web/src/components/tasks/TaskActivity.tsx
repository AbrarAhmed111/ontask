'use client'

import { useState } from 'react'
import { Skeleton } from '@/components/ui/Skeleton'
import { describeEvent } from '@/components/workspaces/WorkspaceActivityFeed'
import { useTaskActivity } from '@/hooks/useTaskActivity'
import { timeAgo } from '@/lib/time'
import type { WorkspaceMember, WorkspaceTask } from '@/types/workspace'

const SHOWN = 5

// What changes when something has happened to the task.
const versionOf = (task: WorkspaceTask) =>
  JSON.stringify([
    task.name,
    task.status,
    task.assignedTo,
    task.description,
    task.dueOn,
    task.priority,
    task.labelIds,
    task.collaborators?.map(part => [part.userId, part.participationStatus]),
  ])

// The history of one task, in its panel. Renders nothing for a task nothing has
// happened to.
export function TaskActivity({
  task,
  members,
}: {
  task: WorkspaceTask
  members: WorkspaceMember[]
}) {
  const events = useTaskActivity(task.id, versionOf(task))
  const [showsAll, setShowsAll] = useState(false)
  if (events?.length === 0) return null
  return (
    <section aria-labelledby={`activity-${task.id}`}>
      <h3
        id={`activity-${task.id}`}
        className="mb-2 text-xs font-bold text-ink"
      >
        Activity
      </h3>
      {!events ? (
        <div className="space-y-2">
          <Skeleton className="h-3 w-2/3" />
          <Skeleton className="h-3 w-1/2" />
        </div>
      ) : (
        <>
          <ol className="space-y-2">
            {(showsAll ? events : events.slice(0, SHOWN)).map(event => {
              const actor = members.find(m => m.userId === event.actorId)
              return (
                <li
                  key={event.id}
                  className="flex items-baseline justify-between gap-3 text-xs text-muted"
                >
                  <span className="min-w-0 break-words">
                    {describeEvent(
                      event,
                      actor?.fullName || actor?.email || 'Someone',
                    ).replace(` "${event.metadata.title}"`, ' this task')}
                  </span>
                  <time
                    dateTime={event.createdAt}
                    className="shrink-0 text-detail"
                  >
                    {timeAgo(event.createdAt)}
                  </time>
                </li>
              )
            })}
          </ol>
          {events.length > SHOWN && !showsAll && (
            <button
              type="button"
              onClick={() => setShowsAll(true)}
              className="mt-2 min-h-8 text-xs font-semibold text-[var(--ws-accent,#375b4b)] hover:underline"
            >
              Show {events.length - SHOWN} more
            </button>
          )}
        </>
      )}
    </section>
  )
}
