'use client'

import { useState } from 'react'
import { Link2, MessageSquare } from 'lucide-react'
import { PersonButton } from '@/components/profile/ProfileContext'
import { WorkspaceMember, WorkspaceTask } from '@/types/workspace'
import { DependencyPicker } from '@/components/goals/DependencyPicker'
import { useTaskLinks } from '@/hooks/useTaskLinks'
import { Avatar } from '@/components/ui/Avatar'
import { WorkspaceTaskCard } from '@/components/workspaces/WorkspaceTaskCard'
import { ParentTaskShell } from '@/components/tasks/ParentTaskShell'
import type { TaskDragProps } from '@/components/tasks/TaskCardShell'
import type { TaskMoveOption } from '@/components/tasks/TaskMoveSelect'
import { TaskPlanMeta } from '@/components/tasks/TaskPlanMeta'
import { TaskNotesPanel } from '@/components/tasks/TaskNotesPanel'
import type { AuthUser } from '@/hooks/useAuth'
import { canDeleteTask, canEditTask } from '@/lib/access'
import { useCan } from '@/components/workspaces/WorkspaceDetailContext'
import { useTaskPlanning } from '@/components/workspaces/TaskPlanningContext'
import { useTaskNoteCount } from '@/components/workspaces/TaskNoteCountsContext'

function AssigneeStack({ members }: { members: WorkspaceMember[] }) {
  const shown = members.slice(0, 3)
  const overflow = members.length - shown.length
  return (
    <div className="flex shrink-0 items-center">
      <div className="flex -space-x-1.5">
        {shown.map(member => (
          <PersonButton
            key={member.userId}
            userId={member.userId}
            name={member.fullName || member.email || 'Member'}
            title={member.fullName || member.email || 'Member'}
            className="rounded-full"
          >
            <Avatar
              person={member}
              className="h-5 w-5 border-2 border-panel text-[8px]"
            />
          </PersonButton>
        ))}
      </div>
      {overflow > 0 && (
        <span className="-ml-1.5 grid h-5 w-5 place-items-center rounded-full border-2 border-panel bg-slate-200 font-mono text-[8px] font-bold text-muted">
          +{overflow}
        </span>
      )}
    </div>
  )
}

// A workspace task that groups subtasks (only ever inside a Goal). The frame
// is shared with the guest's local parents (ParentTaskShell); assignees,
// dependencies and shared notes are the workspace-specific header extras.
export function WorkspaceParentTaskCard({
  parent,
  subtasks,
  allSubtasks = subtasks,
  members,
  user,
  getWorkedSeconds,
  onStart,
  onPause,
  onEmergencyStop,
  onFinish,
  onReopen,
  onEdit,
  onDelete,
  onReassign,
  onAddSubtask,
  onDeleteParent,
  moveOptions,
  onMoveTo,
  drag,
}: {
  parent: WorkspaceTask
  subtasks: WorkspaceTask[]
  // Every subtask, when filters hide some: the totals are about all of them.
  allSubtasks?: WorkspaceTask[]
  members: WorkspaceMember[]
  user: AuthUser | null
  getWorkedSeconds: (task: WorkspaceTask) => number
  onStart: (id: string) => void
  onPause: (task: WorkspaceTask) => void
  onEmergencyStop?: (task: WorkspaceTask) => void
  onFinish: (task: WorkspaceTask) => void
  onReopen?: (task: WorkspaceTask) => void
  onEdit: (task: WorkspaceTask) => void
  onDelete: (id: string) => void
  onReassign: (id: string, userId: string | string[] | null) => void
  onAddSubtask: () => void
  onDeleteParent: () => void
  moveOptions: TaskMoveOption[]
  onMoveTo: (taskId: string, parentId: string | null) => void
  drag?: TaskDragProps
}) {
  const [notesOpen, setNotesOpen] = useState(false)
  const noteCount = useTaskNoteCount(parent.id)
  const planning = useTaskPlanning()
  const can = useCan()
  const assignees = Array.from(
    new Map(
      allSubtasks
        .map(task => members.find(m => m.userId === task.assignedTo))
        .filter((m): m is WorkspaceMember => Boolean(m))
        .map(m => [m.userId, m] as const),
    ).values(),
  )
  const [pickingDependencies, setPickingDependencies] = useState(false)
  const { waitingFor } = useTaskLinks(parent.workspaceId, user?.id)
  const parentBlockedBy = waitingFor(parent.id).map(task => task.name)

  return (
    <ParentTaskShell
      title={parent.name}
      subtasks={allSubtasks}
      getWorkedSeconds={getWorkedSeconds}
      onAddSubtask={onAddSubtask}
      onDelete={
        canDeleteTask(parent, user?.id, can) ? onDeleteParent : undefined
      }
      drag={drag}
      // Set before it was split into subtasks; still reminded about.
      meta={
        <TaskPlanMeta
          task={parent}
          timeZone={planning?.timeZone ?? 'UTC'}
          labels={planning?.labels.labels ?? []}
        />
      }
      extras={
        <>
          {assignees.length > 0 && <AssigneeStack members={assignees} />}
          {parentBlockedBy.length > 0 && (
            <span
              title={`Blocked by: ${parentBlockedBy.join(', ')}`}
              className="shrink-0 whitespace-nowrap rounded-full bg-coral/10 px-2.5 py-1 font-mono text-tiny uppercase text-coral"
            >
              Blocked
            </span>
          )}
          {canEditTask(parent, user?.id, can) && (
            <button
              type="button"
              onClick={() => setPickingDependencies(true)}
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-tiny font-semibold text-muted transition hover:text-[var(--ws-accent,#375b4b)]"
            >
              <Link2 size={12} /> Dependencies
            </button>
          )}
          <button
            type="button"
            onClick={() => setNotesOpen(open => !open)}
            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-tiny font-semibold text-muted transition hover:text-[var(--ws-accent,#375b4b)]"
          >
            <MessageSquare size={12} /> Notes
            {noteCount > 0 && (
              <span
                aria-label={`${noteCount} note${noteCount === 1 ? '' : 's'}`}
              >
                ({noteCount})
              </span>
            )}
          </button>
          {pickingDependencies && (
            <DependencyPicker
              task={parent}
              userId={user?.id}
              onClose={() => setPickingDependencies(false)}
            />
          )}
        </>
      }
      panel={
        notesOpen ? (
          <TaskNotesPanel
            taskId={parent.id}
            workspaceId={parent.workspaceId}
            user={user}
            members={members}
          />
        ) : null
      }
    >
      {subtasks.length < allSubtasks.length && (
        <p className="text-[11px] text-muted">
          Showing {subtasks.length} of {allSubtasks.length} subtasks. The rest
          don&rsquo;t match the filters.
        </p>
      )}
      {subtasks.map(task => (
        <WorkspaceTaskCard
          key={task.id}
          task={task}
          workedSeconds={Math.round(getWorkedSeconds(task))}
          members={members}
          user={user}
          onStart={() => onStart(task.id)}
          onPause={() => onPause(task)}
          onEmergencyStop={
            onEmergencyStop ? () => onEmergencyStop(task) : undefined
          }
          onFinish={() => onFinish(task)}
          onReopen={onReopen ? () => onReopen(task) : undefined}
          onEdit={() => onEdit(task)}
          onDelete={() => onDelete(task.id)}
          onReassign={userId => onReassign(task.id, userId)}
          moveOptions={moveOptions}
          onMoveTo={parentId => onMoveTo(task.id, parentId)}
        />
      ))}
    </ParentTaskShell>
  )
}
