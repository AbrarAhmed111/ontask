'use client'

import { useState } from 'react'
import { Link2, MessageSquare } from 'lucide-react'
import { WorkspaceMember, WorkspaceTask } from '@/types/workspace'
import { DependencyPicker } from '@/components/goals/DependencyPicker'
import { useTaskLinks } from '@/hooks/useTaskLinks'
import { AssigneeStack } from '@/components/workspaces/AssigneePicker'
import { WorkspaceTaskCard } from '@/components/workspaces/WorkspaceTaskCard'
import { ParentTaskShell } from '@/components/tasks/ParentTaskShell'
import type { TaskDragProps } from '@/components/tasks/TaskRow'
import type { TaskMoveOption } from '@/components/tasks/TaskMoveSelect'
import { TaskPlanMeta } from '@/components/tasks/TaskPlanMeta'
import { TaskNotesPanel } from '@/components/tasks/TaskNotesPanel'
import type { AuthUser } from '@/hooks/useAuth'
import { canDeleteTask, canEditTask } from '@/lib/access'
import { useCan } from '@/components/workspaces/WorkspaceDetailContext'
import { useTaskPlanning } from '@/components/workspaces/TaskPlanningContext'
import { useTaskNoteCount } from '@/components/workspaces/TaskNoteCountsContext'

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
  onUpdate,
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
  onUpdate?: (id: string, update: Partial<WorkspaceTask>) => void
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
          {assignees.length > 0 && (
            <AssigneeStack members={assignees} opensProfiles />
          )}
          {parentBlockedBy.length > 0 && (
            <span
              title={`Blocked by: ${parentBlockedBy.join(', ')}`}
              className="shrink-0 whitespace-nowrap rounded-full bg-coral/10 px-2 py-0.5 text-detail font-semibold text-coral"
            >
              Blocked
            </span>
          )}
          {canEditTask(parent, user?.id, can) && (
            <button
              type="button"
              onClick={() => setPickingDependencies(true)}
              className="inline-flex min-h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2 text-xs font-semibold text-muted transition hover:bg-slate-100 hover:text-ink"
            >
              <Link2 size={12} /> Dependencies
            </button>
          )}
          <button
            type="button"
            onClick={() => setNotesOpen(open => !open)}
            className="inline-flex min-h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2 text-xs font-semibold text-muted transition hover:bg-slate-100 hover:text-ink"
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
        <p className="py-2 text-detail text-muted">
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
          onUpdate={onUpdate && (update => onUpdate(task.id, update))}
          onDelete={() => onDelete(task.id)}
          onReassign={userId => onReassign(task.id, userId)}
          moveOptions={moveOptions}
          onMoveTo={parentId => onMoveTo(task.id, parentId)}
        />
      ))}
    </ParentTaskShell>
  )
}
