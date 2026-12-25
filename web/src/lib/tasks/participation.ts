import type {
  TaskCollaborator,
  WorkspaceTask,
  WorkspaceTaskStatus,
} from '@/types/workspace'
import { getWorkspaceLiveSeconds } from '@/lib/tasks/workspaceMappers'

// How one person's part of a task decides the task's own status. The database
// owns this rule (resolve_workspace_task_status and
// apply_workspace_task_status_resolution in supabase/migrations); this is the
// browser's copy, so a click shows its result before the server has answered.
// Keep the two in step.

type Part = Pick<TaskCollaborator, 'participationStatus' | 'removedAt'>

const isOver = (status: WorkspaceTaskStatus) =>
  status === 'completed' || status === 'skipped'

export function resolveTaskStatus(
  collaborators: readonly Part[],
): WorkspaceTaskStatus {
  const parts = collaborators
    .filter(c => c.removedAt === null)
    .map(c => c.participationStatus)
  if (parts.length === 0) return 'queued'
  if (parts.includes('blocked')) return 'blocked'
  if (parts.every(part => part === 'skipped')) return 'skipped'
  // Everyone is done, whether they finished or skipped.
  if (parts.every(isOver)) return 'completed'
  if (parts.includes('working')) return 'working'
  if (parts.includes('paused')) return 'paused'
  return 'queued'
}

// This person's part of the task, or undefined when they are not on it.
export function myPart(
  task: Pick<WorkspaceTask, 'collaborators'>,
  userId: string | undefined,
): TaskCollaborator | undefined {
  return task.collaborators?.find(
    c => c.userId === userId && c.removedAt === null,
  )
}

// The task once `userId`'s part of it is `status`. Someone who acts on a task
// nobody is assigned to joins it, as they do in the database.
export function withMyPart(
  task: WorkspaceTask,
  userId: string,
  status: WorkspaceTaskStatus,
  now: number,
): WorkspaceTask {
  const mine = myPart(task, userId)
  const base: TaskCollaborator = mine ?? {
    id: `${task.id}:${userId}`,
    taskId: task.id,
    workspaceId: task.workspaceId,
    userId,
    participationStatus: 'queued',
    focusedSeconds: 0,
    startedAt: null,
    completedAt: null,
    removedAt: null,
  }
  const updated: TaskCollaborator = {
    ...base,
    participationStatus: status,
    startedAt: status === 'working' ? now : null,
    completedAt: isOver(status) ? now : null,
  }
  const collaborators = mine
    ? task.collaborators!.map(c => (c === mine ? updated : c))
    : [...(task.collaborators ?? []), updated]

  // Only this person's own time is added; a teammate's timer keeps running.
  const workedSeconds =
    mine?.participationStatus === 'working' && mine.startedAt !== null
      ? task.workedSeconds + Math.max(0, now - mine.startedAt) / 1000
      : mine
        ? task.workedSeconds
        : getWorkspaceLiveSeconds(task, now)

  const resolved = resolveTaskStatus(collaborators)
  const starts = collaborators
    .filter(c => c.removedAt === null && c.participationStatus === 'working')
    .map(c => c.startedAt)
    .filter((at): at is number => at !== null)

  return {
    ...task,
    collaborators,
    status: resolved,
    workedSeconds: Math.round(workedSeconds),
    startedAt:
      resolved === 'working' && starts.length > 0 ? Math.min(...starts) : null,
    completedAt: isOver(resolved) ? now : null,
    completedClearedAt: isOver(resolved) ? task.completedClearedAt : null,
  }
}
