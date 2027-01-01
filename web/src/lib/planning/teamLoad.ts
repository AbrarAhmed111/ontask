import { daysBetween } from '@/lib/tasks/planning'
import { assigneeIdsOf } from '@/lib/tasks/taskForm'
import type { WorkspaceTask } from '@/types/workspace'

export type PersonLoad = {
  // null for work nobody is on.
  userId: string | null
  tasks: WorkspaceTask[]
  // Planned time that is left, in seconds. Work planned for several people is
  // shared out between those still on it.
  seconds: number
  // Tasks without a planned time, which `seconds` knows nothing of.
  unplanned: number
  overdue: number
  // Due within the next seven days, today included.
  soon: number
}

const isOver = (status: WorkspaceTask['status']) =>
  status === 'completed' || status === 'skipped'

// What each person still has to do, most work first; work nobody is on last.
// `people` are listed even with nothing to do: that is who has room.
export function teamLoad(
  work: readonly WorkspaceTask[],
  people: readonly string[],
  today: string,
): PersonLoad[] {
  const empty = (userId: string | null): PersonLoad => ({
    userId,
    tasks: [],
    seconds: 0,
    unplanned: 0,
    overdue: 0,
    soon: 0,
  })
  const loads = new Map<string | null, PersonLoad>(
    people.map(id => [id, empty(id)]),
  )
  for (const task of work) {
    if (isOver(task.status)) continue
    const on = assigneeIdsOf(task).filter(id => {
      const part = task.collaborators?.find(
        one => one.userId === id && one.removedAt === null,
      )
      return !part || !isOver(part.participationStatus)
    })
    const left = task.plannedMinutes
      ? Math.max(0, task.plannedMinutes * 60 - task.workedSeconds)
      : 0
    const days = task.dueOn ? daysBetween(today, task.dueOn) : null
    for (const id of on.length ? on : [null]) {
      const load = loads.get(id) ?? empty(id)
      load.tasks.push(task)
      load.seconds += left / Math.max(1, on.length)
      if (!task.plannedMinutes) load.unplanned += 1
      if (days !== null && days < 0) load.overdue += 1
      if (days !== null && days >= 0 && days < 7) load.soon += 1
      loads.set(id, load)
    }
  }
  return [...loads.values()].sort(
    (a, b) =>
      Number(a.userId === null) - Number(b.userId === null) ||
      b.seconds - a.seconds ||
      b.tasks.length - a.tasks.length,
  )
}
