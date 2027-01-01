import { daysBetween } from '@/lib/tasks/planning'
import type { TaskDependency, WorkspaceTask } from '@/types/workspace'

type PlannedTask = Pick<
  WorkspaceTask,
  'id' | 'status' | 'dueOn' | 'startOn' | 'completedAt'
>
type Link = Pick<TaskDependency, 'blockingTaskId' | 'blockedTaskId'>

export type Delay = {
  // The first day the task can be done on, as things stand.
  expectedOn: string
  // How many days after its due date that is.
  days: number
  // The unfinished task it waits for that pushes it there; null when it is late
  // by itself.
  becauseOf: string | null
}

const isOver = (task: PlannedTask) =>
  task.status === 'completed' || task.status === 'skipped'

const addDays = (day: string, days: number) => {
  const date = new Date(`${day}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

// Which open tasks will miss their due date if nothing changes: the overdue
// ones, and those that wait for a task that is late or due after them. A late
// task is taken to be finished today at best, and a waiting one starts the day
// what it waits for is done and keeps its planned length. Tasks without a due
// date pass a delay on but are never late themselves.
export function findDelays(
  tasks: readonly PlannedTask[],
  links: readonly Link[],
  today: string,
): Map<string, Delay> {
  const byId = new Map(tasks.map(task => [task.id, task]))
  const before = new Map<string, string[]>()
  for (const { blockingTaskId, blockedTaskId } of links)
    before.set(blockedTaskId, [
      ...(before.get(blockedTaskId) ?? []),
      blockingTaskId,
    ])

  type Finish = { on: string | null; because: string | null }
  const known = new Map<string, Finish>()
  const finishOf = (id: string, above: ReadonlySet<string>): Finish => {
    const found = known.get(id)
    if (found) return found
    const task = byId.get(id)
    // A loop cannot be made, but one in old data must not hang the page.
    if (!task || isOver(task) || above.has(id))
      return { on: null, because: null }

    let on = task.dueOn && task.dueOn < today ? today : (task.dueOn ?? null)
    let because: string | null = null
    const length =
      task.startOn && task.dueOn
        ? Math.max(0, daysBetween(task.startOn, task.dueOn))
        : 0
    const path = new Set(above).add(id)
    for (const blocker of before.get(id) ?? []) {
      const ready = finishOf(blocker, path).on
      if (!ready) continue
      const end = addDays(ready, length)
      if (on === null || end > on) {
        on = end
        because = blocker
      }
    }
    const finish = { on, because }
    known.set(id, finish)
    return finish
  }

  const delays = new Map<string, Delay>()
  for (const task of tasks) {
    if (isOver(task) || !task.dueOn) continue
    const { on, because } = finishOf(task.id, new Set())
    if (on && on > task.dueOn)
      delays.set(task.id, {
        expectedOn: on,
        days: daysBetween(task.dueOn, on),
        becauseOf: because,
      })
  }
  return delays
}

// Everything a task waits for, and everything that waits for it, nearest first.
export function chainOf(
  taskId: string,
  links: readonly Link[],
): { before: string[]; after: string[] } {
  const walk = (next: (id: string) => string[]) => {
    const seen = new Set([taskId])
    const found: string[] = []
    let level = [taskId]
    while (level.length) {
      level = [...new Set(level.flatMap(next))].filter(id => !seen.has(id))
      level.forEach(id => seen.add(id))
      found.push(...level)
    }
    return found
  }
  return {
    before: walk(id =>
      links.filter(l => l.blockedTaskId === id).map(l => l.blockingTaskId),
    ),
    after: walk(id =>
      links.filter(l => l.blockingTaskId === id).map(l => l.blockedTaskId),
    ),
  }
}
