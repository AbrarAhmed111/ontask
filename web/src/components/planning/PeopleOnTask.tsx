import { PersonButton } from '@/components/profile/ProfileContext'
import { Avatar } from '@/components/ui/Avatar'
import { assigneeIdsOf } from '@/lib/tasks/taskForm'
import type {
  TaskCollaborator,
  WorkspaceMember,
  WorkspaceTask,
  WorkspaceTaskStatus,
} from '@/types/workspace'

export const STATE_LABELS: Record<WorkspaceTaskStatus, string> = {
  queued: 'To do',
  working: 'Working',
  paused: 'Paused',
  blocked: 'Blocked',
  completed: 'Done',
  skipped: 'Skipped',
}

const STATE_DOTS: Record<WorkspaceTaskStatus, string> = {
  queued: 'bg-slate-300',
  working: 'bg-emerald-500',
  paused: 'bg-amber-400',
  blocked: 'bg-coral',
  completed: 'bg-sage',
  skipped: 'bg-sage',
}

export function personName(
  person: Pick<WorkspaceMember, 'fullName' | 'email'> | undefined,
): string {
  return person?.fullName || person?.email || 'Former member'
}

// Who is on a task. One person is a face and a first name; with more, each one
// also shows how far their own part is, since the task waits for all of them.
export function PeopleOnTask({
  task,
  members,
  isPlain = false,
}: {
  task: Pick<WorkspaceTask, 'collaborators' | 'assignedTo'>
  members: Pick<
    WorkspaceMember,
    'userId' | 'fullName' | 'email' | 'avatarUrl'
  >[]
  // Inside of something that is clicked as a whole.
  isPlain?: boolean
}) {
  const ids = assigneeIdsOf(task)
  if (ids.length === 0)
    return <span className="text-tiny text-muted">Unassigned</span>
  const partOf = (id: string): TaskCollaborator | undefined =>
    task.collaborators?.find(
      part => part.userId === id && part.removedAt === null,
    )
  return (
    <ul className="flex min-w-0 flex-wrap items-center gap-1">
      {ids.map(id => {
        const member = members.find(m => m.userId === id)
        const name = personName(member)
        const state = partOf(id)?.participationStatus
        const showState = ids.length > 1 && state !== undefined
        return (
          <li key={id} className="flex min-w-0 max-w-full">
            <PersonButton
              userId={isPlain ? null : member?.userId}
              name={name}
              title={showState ? `${name}: ${STATE_LABELS[state]}` : name}
              className="inline-flex min-h-6 max-w-full items-center gap-1 rounded-full bg-slate-100 py-0.5 pl-0.5 pr-1.5 text-tiny font-semibold text-ink/80"
            >
              <Avatar
                person={member ?? { fullName: name }}
                className="h-4 w-4 shrink-0 text-[8px]"
              />
              <span className="max-w-20 truncate">{name.split(' ')[0]}</span>
              {showState && (
                <>
                  <span
                    aria-hidden
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${STATE_DOTS[state]}`}
                  />
                  <span className="shrink-0 font-medium text-muted">
                    {STATE_LABELS[state]}
                  </span>
                </>
              )}
            </PersonButton>
          </li>
        )
      })}
    </ul>
  )
}
