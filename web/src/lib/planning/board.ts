import { priorityRank } from '@/lib/development/tracking'
import { myPart } from '@/lib/tasks/participation'
import { compareDue } from '@/lib/tasks/planning'
import type { TaskSort } from '@/lib/tasks/taskFilters'
import { timerLockReason } from '@/lib/tasks/timerPermissions'
import type { WorkspaceTask, WorkspaceTaskStatus } from '@/types/workspace'

// The board's columns and what moving a card does. A column is worked out from
// the task's own status, never stored, so it cannot disagree with the timer.
// The database decides who may do what (start, complete, reopen and
// return_workspace_task_to_queue); this mirrors it so the board can say why
// not before asking.

export type BoardColumn = 'todo' | 'progress' | 'blocked' | 'done'

export const BOARD_COLUMNS: BoardColumn[] = [
  'todo',
  'progress',
  'blocked',
  'done',
]

export const COLUMN_LABELS: Record<BoardColumn, string> = {
  todo: 'To do',
  progress: 'In progress',
  blocked: 'Blocked',
  done: 'Done',
}

export type BoardAction = 'start' | 'finish' | 'reopen' | 'queue'
export type BoardMove = { action: BoardAction } | { refused: string }

export type BoardContext = {
  userId: string | undefined
  isPersonal: boolean
  // Names of the unfinished tasks this one waits on.
  waitingOn: string[]
  subtasks: number
  openSubtasks: number
  nameOf: (userId: string) => string
}

const isOver = (status: WorkspaceTaskStatus) =>
  status === 'completed' || status === 'skipped'

export function columnOf(task: Pick<WorkspaceTask, 'status'>): BoardColumn {
  switch (task.status) {
    case 'working':
    case 'paused':
      return 'progress'
    case 'blocked':
      return 'blocked'
    case 'completed':
    case 'skipped':
      return 'done'
    default:
      return 'todo'
  }
}

const listFormat = new Intl.ListFormat('en', { type: 'conjunction' })

// "Sara", "Sara and Ben".
export function nameList(names: string[]): string {
  return listFormat.format(names)
}

// Everyone else whose part of the task is not finished.
export function othersStillOn(
  task: Pick<WorkspaceTask, 'collaborators'>,
  userId: string | undefined,
): string[] {
  return (task.collaborators ?? [])
    .filter(
      part =>
        part.removedAt === null &&
        part.userId !== userId &&
        !isOver(part.participationStatus),
    )
    .map(part => part.userId)
}

// "Sara is still on it.", "Sara and Ben are still on it."
export function stillOnIt(
  names: string[],
  doing: 'still on it' | 'working on it' = 'still on it',
): string {
  return `${nameList(names)} ${names.length === 1 ? 'is' : 'are'} ${doing}.`
}

// What dropping the task in `column` does: an action, a reason it can't be
// done, or null when it is already there.
export function moveFor(
  task: WorkspaceTask,
  column: BoardColumn,
  context: BoardContext,
): BoardMove | null {
  const from = columnOf(task)
  if (from === column) return null
  if (column === 'blocked')
    return {
      refused: 'To block a task, open it and say what is in the way.',
    }
  if (from === 'blocked')
    return { refused: 'Resolve what blocks it first. Open it to do that.' }

  const locked = timerLockReason(task, context)
  if (locked) return { refused: `${locked}.` }

  if (from === 'done')
    return column === 'todo'
      ? { action: 'reopen' }
      : { refused: 'Move it back to To do first, then start it.' }

  const own = myPart(task, context.userId)?.participationStatus
  if (own && isOver(own))
    return {
      refused: `Your part is done. ${stillOnIt(othersStillOn(task, context.userId).map(context.nameOf))}`,
    }

  if (column === 'done') {
    if (context.openSubtasks > 0)
      return {
        refused:
          context.openSubtasks === 1
            ? 'Finish its open subtask first.'
            : `Finish its ${context.openSubtasks} open subtasks first.`,
      }
    return { action: 'finish' }
  }

  if (column === 'todo') {
    if (own === 'queued') {
      const working = (task.collaborators ?? []).filter(
        part =>
          part.removedAt === null &&
          part.userId !== context.userId &&
          part.participationStatus === 'working',
      )
      const people = working.length
        ? working.map(part => part.userId)
        : othersStillOn(task, context.userId)
      return {
        refused: `You have not started it. ${stillOnIt(
          people.map(context.nameOf),
          working.length ? 'working on it' : 'still on it',
        )}`,
      }
    }
    return { action: 'queue' }
  }

  if (context.subtasks > 0)
    return { refused: 'Start one of its subtasks instead.' }
  if (context.waitingOn.length > 0)
    return { refused: `Waiting on ${nameList(context.waitingOn)}.` }
  return { action: 'start' }
}

// Whether the card can go anywhere at all, and why not. Decides if it gets a
// handle.
export function lockReason(
  task: WorkspaceTask,
  context: BoardContext,
): string | null {
  let reason: string | null = null
  for (const column of BOARD_COLUMNS) {
    const move = moveFor(task, column, context)
    if (!move) continue
    if ('action' in move) return null
    if (column !== 'blocked') reason ??= move.refused
  }
  return reason
}

// Where the menu of a task on a phone can move it. Starting it is a button of
// its own there.
export const movesOnTouch = (
  task: WorkspaceTask,
  context: BoardContext,
): BoardColumn[] =>
  BOARD_COLUMNS.filter(column => {
    const move = moveFor(task, column, context)
    return move && 'action' in move && move.action !== 'start'
  })

// The shared order of the whole workspace: tasks outside a Goal, then each
// Goal's in the Goals' own order, with subtasks right after their parent.
// `tasks` arrive by position, which only means something inside one Goal.
function inSharedOrder(
  tasks: WorkspaceTask[],
  goalIds: string[],
): WorkspaceTask[] {
  const index = new Map(tasks.map((task, i) => [task.id, i]))
  const goalRank = new Map(goalIds.map((id, i) => [id, i]))
  const key = (task: WorkspaceTask): number[] => {
    const own = index.get(task.id)!
    const parent = task.parentTaskId ? index.get(task.parentTaskId) : undefined
    return [
      task.goalId ? (goalRank.get(task.goalId) ?? goalIds.length) : -1,
      parent ?? own,
      parent === undefined ? 0 : 1,
      own,
    ]
  }
  const keys = new Map(tasks.map(task => [task.id, key(task)]))
  return [...tasks].sort((a, b) => {
    const left = keys.get(a.id)!
    const right = keys.get(b.id)!
    const at = left.findIndex((value, i) => value !== right[i])
    return at < 0 ? 0 : left[at] - right[at]
  })
}

export function boardColumns(
  tasks: WorkspaceTask[],
  sort: TaskSort,
  goalIds: string[],
): Record<BoardColumn, WorkspaceTask[]> {
  // Array.prototype.sort is stable, so equal tasks keep the shared order.
  const ordered = inSharedOrder(tasks, goalIds)
  if (sort === 'due') ordered.sort(compareDue)
  if (sort === 'priority')
    ordered.sort((a, b) => priorityRank(b.priority) - priorityRank(a.priority))

  const columns: Record<BoardColumn, WorkspaceTask[]> = {
    todo: [],
    progress: [],
    blocked: [],
    done: [],
  }
  for (const task of ordered)
    if (task.completedClearedAt == null) columns[columnOf(task)].push(task)
  if (sort === 'manual')
    columns.done.sort((a, b) => (b.completedAt ?? 0) - (a.completedAt ?? 0))
  return columns
}

// What the card's quick timer button does for this person: pause their running
// timer, start (or resume) one, or nothing.
export function timerButton(
  task: WorkspaceTask,
  context: BoardContext,
): 'start' | 'pause' | null {
  if (task.status === 'blocked' || timerLockReason(task, context)) return null
  const own = myPart(task, context.userId)?.participationStatus ?? task.status
  if (own === 'working') return 'pause'
  if (isOver(own) || context.subtasks > 0 || context.waitingOn.length > 0)
    return null
  return 'start'
}

// What to tell someone whose move did not move the card, because other people
// are on the task too. Null when the card goes where they dropped it.
export function sharedMoveNote(
  task: WorkspaceTask,
  action: BoardAction,
  context: BoardContext,
): string | null {
  const others = othersStillOn(task, context.userId)
  if (action === 'finish')
    return others.length > 0
      ? `Your part is done. ${stillOnIt(others.map(context.nameOf))}`
      : null
  if (action !== 'queue') return null
  const parts = (task.collaborators ?? []).filter(
    part => part.removedAt === null && part.userId !== context.userId,
  )
  const working = parts.filter(part => part.participationStatus === 'working')
  if (working.length > 0)
    return `Your part is back in To do. ${stillOnIt(
      working.map(part => context.nameOf(part.userId)),
      'working on it',
    )}`
  return parts.some(part => part.participationStatus === 'paused')
    ? 'Your part is back in To do. Someone else has started theirs.'
    : null
}
