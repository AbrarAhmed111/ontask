import { myPart } from '@/lib/tasks/participation'
import { compareDue } from '@/lib/tasks/planning'
import { assigneeIdsOf } from '@/lib/tasks/taskForm'
import type {
  Goal,
  WorkspaceTask,
  WorkspaceTaskStatus,
} from '@/types/workspace'

const isOver = (status: WorkspaceTaskStatus) =>
  status === 'completed' || status === 'skipped'

// The lists of a workspace's first page on a phone (PhoneHome):
//   running  tasks this person's own timer is on
//   mine     their other open tasks: started ones, then what is due first
//   others   who else is working, on what
//   blocked  everybody's blocked tasks, which are not in `mine`
// A task made of subtasks is no work of its own, and a finished or archived
// Goal has none left.
export function phoneHome(
  tasks: WorkspaceTask[],
  goals: Pick<Goal, 'id' | 'status'>[],
  userId: string | undefined,
  isPersonal: boolean,
) {
  const closed = new Set(
    goals.filter(goal => goal.status !== 'active').map(goal => goal.id),
  )
  const parents = new Set(tasks.map(task => task.parentTaskId))
  const open = tasks.filter(
    task =>
      !isOver(task.status) &&
      !(task.goalId && closed.has(task.goalId)) &&
      !parents.has(task.id),
  )
  // In a Personal Workspace every task is this person's, assigned or not.
  const own = open.flatMap(task => {
    const part = myPart(task, userId)?.participationStatus
    const isMine =
      isPersonal || (userId && assigneeIdsOf(task).includes(userId))
    return isMine ? [{ task, status: part ?? task.status }] : []
  })

  return {
    running: own.filter(o => o.status === 'working').map(o => o.task),
    mine: own
      .filter(
        o =>
          o.status !== 'working' &&
          !isOver(o.status) &&
          o.task.status !== 'blocked',
      )
      .sort(
        (a, b) =>
          Number(b.status === 'paused') - Number(a.status === 'paused') ||
          compareDue(a.task, b.task),
      )
      .map(o => o.task),
    others: isPersonal
      ? []
      : open.flatMap(task => {
          const parts = (task.collaborators ?? []).filter(
            part => part.removedAt === null,
          )
          const working = parts.length
            ? parts
                .filter(part => part.participationStatus === 'working')
                .map(part => part.userId)
            : task.status === 'working' && task.assignedTo
              ? [task.assignedTo]
              : []
          return working
            .filter(id => id !== userId)
            .map(id => ({ userId: id, task }))
        }),
    blocked: open.filter(task => task.status === 'blocked'),
  }
}
