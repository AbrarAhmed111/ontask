import { workspaceToday } from '@/lib/dailyUpdates'
import { Delay, findDelays } from '@/lib/planning/delays'
import { daysBetween, isPastDue } from '@/lib/tasks/planning'
import { assigneeIdsOf } from '@/lib/tasks/taskForm'
import type { Goal, TaskDependency, WorkspaceTask } from '@/types/workspace'

const isOver = (task: WorkspaceTask) =>
  task.status === 'completed' || task.status === 'skipped'

// The work of a workspace that can be done: not the tasks of a finished or
// archived Goal, and not a task that is only its subtasks. Every number on the
// overview is counted from this one list, so they always agree.
export function workOf(
  tasks: readonly WorkspaceTask[],
  goals: readonly Pick<Goal, 'id' | 'status'>[],
): WorkspaceTask[] {
  const closed = new Set(
    goals.filter(goal => goal.status !== 'active').map(goal => goal.id),
  )
  const parents = new Set(tasks.map(task => task.parentTaskId))
  return tasks.filter(
    task =>
      task.completedClearedAt == null &&
      !(task.goalId && closed.has(task.goalId)) &&
      !parents.has(task.id),
  )
}

export function countWork(
  work: readonly WorkspaceTask[],
  timeZone: string,
  now: number,
) {
  const today = workspaceToday(timeZone, new Date(now))
  const on = (status: WorkspaceTask['status']) =>
    work.filter(task => task.status === status).length
  const working = on('working')
  const blocked = on('blocked')
  return {
    working,
    blocked,
    todo: work.filter(task => !isOver(task)).length - working - blocked,
    completedToday: work.filter(
      task =>
        task.status === 'completed' &&
        task.completedAt !== null &&
        workspaceToday(timeZone, new Date(task.completedAt)) === today,
    ).length,
  }
}

export type AttentionItem = {
  task: WorkspaceTask
  kind: 'overdue' | 'blocked' | 'delayed' | 'unassigned'
  // Days late, or days until it is due.
  days: number
  delay?: Delay
}

const URGENCY: AttentionItem['kind'][] = [
  'overdue',
  'blocked',
  'delayed',
  'unassigned',
]
// How close the due date of a task nobody is on has to be.
const SOON = 3

// What a team has to look at, each task once, for its most pressing reason.
export function needsAttention(
  work: readonly WorkspaceTask[],
  // Every task: a chain can run through one that is not in `work`.
  tasks: readonly WorkspaceTask[],
  links: readonly TaskDependency[],
  {
    timeZone,
    now,
    isPersonal,
  }: { timeZone: string; now: number; isPersonal: boolean },
): AttentionItem[] {
  const today = workspaceToday(timeZone, new Date(now))
  const delays = findDelays(tasks, links, today)
  const items = work.flatMap((task): AttentionItem[] => {
    if (isOver(task)) return []
    const until = task.dueOn ? daysBetween(today, task.dueOn) : null
    const delay = delays.get(task.id)
    if (task.status === 'blocked')
      return [{ task, kind: 'blocked', days: Math.max(0, -(until ?? 0)) }]
    if (isPastDue(task, timeZone, now))
      return [{ task, kind: 'overdue', days: -(until ?? 0) }]
    if (delay) return [{ task, kind: 'delayed', days: delay.days, delay }]
    if (
      !isPersonal &&
      until !== null &&
      until <= SOON &&
      assigneeIdsOf(task).length === 0
    )
      return [{ task, kind: 'unassigned', days: until }]
    return []
  })
  return items.sort(
    (a, b) =>
      URGENCY.indexOf(a.kind) - URGENCY.indexOf(b.kind) ||
      (a.kind === 'unassigned' ? a.days - b.days : b.days - a.days),
  )
}
