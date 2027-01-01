import { TaskDependency, WorkspaceTask } from '@/types/workspace'

export type TaskDependencyRow = {
  id: string
  workspace_id: string
  goal_id: string | null
  blocking_task_id: string
  blocked_task_id: string
  created_by: string
  created_at: string
}

export function rowToDependency(row: TaskDependencyRow): TaskDependency {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    goalId: row.goal_id,
    blockingTaskId: row.blocking_task_id,
    blockedTaskId: row.blocked_task_id,
    createdBy: row.created_by,
    createdAt: row.created_at,
  }
}

// What a link needs to know of the task at its other end.
export type LinkedTask = Pick<
  WorkspaceTask,
  'id' | 'name' | 'status' | 'goalId'
>

const DONE_STATUSES = new Set(['completed', 'skipped'])

// A task is ready once every task that blocks it is completed or skipped.
// Multiple blockers are AND'd together — still "simple" (no scheduling, no
// graph analysis), just more than a single predecessor.
export function isTaskReady(
  taskId: string,
  dependencies: TaskDependency[],
  tasksById: Map<string, LinkedTask>,
): boolean {
  return dependencies
    .filter(dep => dep.blockedTaskId === taskId)
    .every(dep => {
      const blocker = tasksById.get(dep.blockingTaskId)
      return blocker ? DONE_STATUSES.has(blocker.status) : true
    })
}

// The tasks currently blocking `taskId` (i.e. not yet completed/skipped) —
// what the UI shows as "Blocked by: X, Y".
export function blockingTasksFor(
  taskId: string,
  dependencies: TaskDependency[],
  tasksById: Map<string, LinkedTask>,
): LinkedTask[] {
  return dependencies
    .filter(dep => dep.blockedTaskId === taskId)
    .map(dep => tasksById.get(dep.blockingTaskId))
    .filter((task): task is LinkedTask => {
      if (!task) return false
      return !DONE_STATUSES.has(task.status)
    })
}

export function tasksById(tasks: WorkspaceTask[]): Map<string, WorkspaceTask> {
  return new Map(tasks.map(task => [task.id, task]))
}
